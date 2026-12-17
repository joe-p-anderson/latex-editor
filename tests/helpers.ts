import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'

export const ERRORS_VAULT = resolve(import.meta.dirname, '../fixtures/errors')
const FIXTURES = resolve(import.meta.dirname, '../fixtures')
/** Stand-ins for the TeX distribution's files, so suggestions don't need MiKTeX. */
const TEXMF = join(ERRORS_VAULT, 'texmf')

/**
 * A committed log, with the absolute paths of the machine that made it moved
 * into this repo: the template classes to fixtures/, and the TeX
 * distribution's files to the stand-ins in fixtures/errors/texmf (a file with
 * no stand-in is simply not found, as on a machine without TeX).
 */
function relocate(log: string): string {
  return log
    .replace(/[A-Za-z]:\\[^\s()]*?\\fixtures\\/g, () => FIXTURES + sep)
    .replace(/[A-Za-z]:\\[^\s()]*?\\MiKTeX\\/g, () => TEXMF + sep)
}

export interface Expectation {
  rule: string
  line?: number
  suggest?: string
  package?: string
  opened?: number
  nosuggest?: boolean
}

export interface ErrorCase {
  name: string // e.g. 01_undefined_command
  tex: string // file name in the errors vault
  log: string // the committed log text
  expect: Expectation
}

/** The broken documents in fixtures/errors, with the `% expect:` line from each. */
export function errorCases(): ErrorCase[] {
  return readdirSync(ERRORS_VAULT)
    .filter((f) => /^\d+_.*\.tex$/.test(f))
    .sort()
    .map((tex) => {
      const name = tex.replace(/\.tex$/, '')
      const src = readFileSync(join(ERRORS_VAULT, tex), 'utf8')
      const m = /^% expect: (\S+)(?: @(\d+))?(.*)$/m.exec(src)
      if (!m) throw new Error(`${tex} has no "% expect:" line`)
      const opts: Record<string, string | true> = Object.fromEntries(
        [...m[3].matchAll(/(\w+)(?:=(\S+))?/g)].map((o) => [o[1], o[2] ?? true]),
      )
      return {
        name,
        tex,
        log: relocate(readFileSync(join(ERRORS_VAULT, 'logs', `${name}.log`), 'utf8')),
        expect: {
          rule: m[1],
          line: m[2] ? Number(m[2]) : undefined,
          suggest: opts.suggest as string | undefined,
          package: opts.package as string | undefined,
          opened: opts.opened ? Number(opts.opened) : undefined,
          nosuggest: opts.nosuggest === true,
        },
      }
    })
}
