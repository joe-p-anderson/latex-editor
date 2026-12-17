import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ISSUE_FORMS } from '../src/shared/about'

const dir = join(__dirname, '..', '.github', 'ISSUE_TEMPLATE')
const read = (name: string) => readFileSync(join(dir, name), 'utf8')
/** The `id:` of each field in an issue form. */
const ids = (form: string) => [...form.matchAll(/^\s+id:\s*["']?([\w-]+)/gm)].map((m) => m[1])

const WARNING = "Issues are public. Don't include grades, names, or unsubmitted work you don't want others to see. No GitHub account? Use Help → Email a Report… in endleaf."

describe('the GitHub issue forms', () => {
  it.each(Object.entries(ISSUE_FORMS))('%s form has every field the app fills in', (_name, form) => {
    expect(ids(read(form.template))).toEqual(expect.arrayContaining([...form.fields]))
  })

  it.each(Object.values(ISSUE_FORMS).map((f) => f.template))('%s opens with the public-issues warning', (template) => {
    expect(read(template)).toContain(WARNING)
  })

  it('label bugs "bug" and feature requests "enhancement"', () => {
    expect(read(ISSUE_FORMS.bug.template)).toMatch(/^labels:\s*\[\s*["']?bug["']?\s*\]/m)
    expect(read(ISSUE_FORMS.feature.template)).toMatch(/^labels:\s*\[\s*["']?enhancement["']?\s*\]/m)
  })

  it('keep blank issues enabled', () => {
    expect(read('config.yml')).toMatch(/^blank_issues_enabled:\s*true/m)
  })
})
