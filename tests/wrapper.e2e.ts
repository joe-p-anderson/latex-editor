// End to end: a wrapper file, which passes options to a class and \inputs a
// whole document, builds as a document of its own (GitHub issue 2).
// Needs MiKTeX: npm run test:e2e
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CompileResult } from '../src/shared/api'

const DOC = '\\documentclass{article}\n\\begin{document}\nHello\n\\typeout{TWOCOLUMN=\\csname if@twocolumn\\endcsname yes\\else no\\fi}\n\\end{document}\n'
const WRAPPER = '\\PassOptionsToClass{twocolumn}{article}\n\\input{doc}\n'
const dirs: string[] = []
const settle: (() => Promise<unknown>)[] = []

let dir: string
let c: typeof import('../src/main/compile')
let vault: import('../src/main/vault').Vault

/** A fresh vault, and fresh modules: the last document built is remembered in one. */
beforeEach(async () => {
  vi.resetModules()
  c = await import('../src/main/compile')
  settle.push((await import('../src/main/preamble')).formatsBuilt)
  const { Vault } = await import('../src/main/vault')
  // The long path: TeX can't read a Windows short name (JANDER~1).
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'latex-editor-wrapper-')))
  dirs.push(dir)
  mkdirSync(join(dir, 'sub'))
  for (const d of ['', 'sub/']) {
    writeFileSync(join(dir, `${d}doc.tex`), DOC)
    writeFileSync(join(dir, `${d}wrap.tex`), WRAPPER)
  }
  vault = new Vault(dir)
  await vault.load()
})
afterAll(async () => {
  for (const f of settle) await f()
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
})

const errors = (r: CompileResult) => r.problems.filter((p) => p.severity === 'error' && !p.hidden)
function expectBuilt(r: CompileResult | null, root: string, twocolumn: boolean): void {
  expect(errors(r!)).toEqual([])
  expect(r).toMatchObject({ ok: true, root })
  expect(r!.log).toContain(`TWOCOLUMN=${twocolumn ? 'yes' : 'no'}`)
}

describe('a \\PassOptionsToClass wrapper', () => {
  it('builds and publishes its own PDF before anything else was built', async () => {
    expectBuilt(await c.compile(vault, 'wrap.tex'), 'wrap.tex', true)
    expect(existsSync(join(dir, 'pdf/wrap.pdf'))).toBe(true)
    expect(existsSync(join(dir, 'pdf/doc.pdf'))).toBe(false)
  })

  it('builds after the document it wraps, leaving that PDF alone, and the document still builds itself', async () => {
    expectBuilt(await c.compile(vault, 'doc.tex'), 'doc.tex', false)
    const before = readFileSync(join(dir, 'pdf/doc.pdf'))
    expectBuilt(await c.compile(vault, 'wrap.tex'), 'wrap.tex', true)
    expect(existsSync(join(dir, 'pdf/wrap.pdf'))).toBe(true)
    expect(readFileSync(join(dir, 'pdf/doc.pdf')).equals(before)).toBe(true)
    expectBuilt(await c.compile(vault, 'doc.tex'), 'doc.tex', false)
  })

  it('builds in a subfolder', async () => {
    expectBuilt(await c.compile(vault, 'sub/wrap.tex'), 'sub/wrap.tex', true)
    expect(existsSync(join(dir, 'pdf/sub/wrap.pdf'))).toBe(true)
  })

  it('counts unsaved text, its own and the document\'s, in a preview', async () => {
    writeFileSync(join(dir, 'wrap.tex'), '')
    expectBuilt(await c.compileDraft(vault, 'wrap.tex', { 'wrap.tex': WRAPPER }), 'wrap.tex', true)
    writeFileSync(join(dir, 'wrap.tex'), WRAPPER)
    writeFileSync(join(dir, 'doc.tex'), '')
    expectBuilt(await c.compileDraft(vault, 'wrap.tex', { 'doc.tex': DOC }), 'wrap.tex', true)
  })
})

describe('what still comes before or after a wrapper', () => {
  it('a % !TEX root comment wins', async () => {
    writeFileSync(join(dir, 'wrap.tex'), `% !TEX root = doc.tex\n${WRAPPER}`)
    expect(await c.resolveRoot(vault, 'wrap.tex')).toBe('doc.tex')
  })

  it('a wrapper wins over a marked paper that includes it', async () => {
    writeFileSync(join(dir, 'book.tex'), '\\documentclass{book}\n\\begin{document}\n\\input{wrap}\n\\end{document}\n')
    writeFileSync(join(dir, '.vault.json'), JSON.stringify({ papers: ['book.tex'] }))
    await vault.load()
    expect(await c.resolveRoot(vault, 'wrap.tex')).toBe('wrap.tex')
  })

  it('a section with a standalone figure still builds its paper', async () => {
    writeFileSync(join(dir, 'fig.tex'), '\\documentclass{standalone}\n\\begin{document}x\\end{document}\n')
    writeFileSync(join(dir, 'section.tex'), '\\section{A}\n\\input{fig}\n')
    writeFileSync(join(dir, 'paper.tex'), '\\documentclass{article}\n\\usepackage{standalone}\n\\begin{document}\n\\input{section}\n\\end{document}\n')
    writeFileSync(join(dir, '.vault.json'), JSON.stringify({ papers: ['paper.tex'] }))
    await vault.load()
    expect(await c.resolveRoot(vault, 'section.tex')).toBe('paper.tex')
  })
})
