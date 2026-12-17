import { describe, expect, it } from 'vitest'
import { bugReportUrl, emailReportUrl, featureRequestUrl, isReportUrl } from '../src/shared/about'

const INFO = { version: '0.2.0', os: 'Windows 10.0.19045 (x64)' }
const NEW_ISSUE = 'https://github.com/joe-p-anderson/latex-editor/issues/new'

describe('Report a Bug', () => {
  const url = new URL(bugReportUrl(INFO))

  it("opens the bug-report form on endleaf's GitHub", () => {
    expect(`${url.origin}${url.pathname}`).toBe(NEW_ISSUE)
    expect(url.searchParams.get('template')).toBe('bug_report.yml')
  })

  it('fills in the version and OS, and nothing else about the machine', () => {
    expect(url.searchParams.get('version')).toBe('0.2.0')
    expect(url.searchParams.get('os')).toBe('Windows 10.0.19045 (x64)')
    expect([...url.searchParams.keys()].sort()).toEqual(['os', 'template', 'version'])
  })
})

describe('Request a Feature', () => {
  const url = new URL(featureRequestUrl(INFO))

  it('opens the feature-request form with the version filled in, and nothing else', () => {
    expect(`${url.origin}${url.pathname}`).toBe(NEW_ISSUE)
    expect(url.searchParams.get('template')).toBe('feature_request.yml')
    expect(url.searchParams.get('version')).toBe('0.2.0')
    expect([...url.searchParams.keys()].sort()).toEqual(['template', 'version'])
  })
})

describe('Email a Report', () => {
  const mail = emailReportUrl(INFO)
  const [address, query] = mail.replace(/^mailto:/, '').split('?')
  const params = new URLSearchParams(query)

  it('opens a new email with no recipient, for the student to fill in', () => {
    expect(mail.startsWith('mailto:?')).toBe(true)
    expect(address).toBe('')
  })

  it('has the subject "endleaf bug report"', () => {
    expect(params.get('subject')).toBe('endleaf bug report')
  })

  it("has the bug form's headings and the version and OS in its body, and nothing else", () => {
    const body = params.get('body')!
    expect(body).toContain('What happened, and what did you expect?')
    expect(body).toContain('Steps to reproduce')
    expect(body).toContain('endleaf 0.2.0 on Windows 10.0.19045 (x64)')
    expect([...params.keys()].sort()).toEqual(['body', 'subject'])
  })

  it('encodes spaces as %20, which mail apps read, not +', () => {
    expect(mail).not.toContain('+')
    expect(mail).toContain('endleaf%20bug%20report')
  })
})

describe('the report links the main process lets open', () => {
  it('include the three the app builds', () => {
    for (const url of [bugReportUrl(INFO), featureRequestUrl(INFO), emailReportUrl(INFO)]) expect(isReportUrl(url), url).toBe(true)
  })

  it('include a form with fewer of its fields filled in, and an email with only a subject or none', () => {
    for (const url of [`${NEW_ISSUE}?template=bug_report.yml`, `${NEW_ISSUE}?template=feature_request.yml&version=0.2.0`, 'mailto:?subject=hi', 'mailto:'])
      expect(isReportUrl(url), url).toBe(true)
  })

  it.each([
    'mailto:someone@example.com?subject=hi',
    'mailto:someone@example.com',
    // A recipient can hide in the query too.
    'mailto:?to=someone@example.com&subject=hi',
    'mailto:?cc=someone@example.com',
    'mailto:?bcc=someone@example.com',
    'mailto:?subject=hi&TO=someone@example.com',
    'mailto:?attach=C:/secret.txt',
    'mailto:?subject=a&subject=b',
    `${NEW_ISSUE}`,
    `${NEW_ISSUE}?body=hi`,
    `${NEW_ISSUE}?template=other.yml`,
    `${NEW_ISSUE}?template=bug_report.yml.evil`,
    // Only the template and that form's own fields: nothing else filled in.
    `${NEW_ISSUE}?template=bug_report.yml&version=0.2.0&os=Windows&title=hi`,
    `${NEW_ISSUE}?template=bug_report.yml&body=hi`,
    `${NEW_ISSUE}?template=bug_report.yml&labels=x&assignees=someone`,
    `${NEW_ISSUE}?template=feature_request.yml&version=0.2.0&os=Windows`,
    `${NEW_ISSUE}?template=bug_report.yml&template=feature_request.yml`,
    `${NEW_ISSUE}?template=bug_report.yml&version=1&version=2`,
    `${NEW_ISSUE}?template=bug_report.yml#x`,
    'https://someone@github.com/joe-p-anderson/latex-editor/issues/new?template=bug_report.yml',
    'https://someone:pw@github.com/joe-p-anderson/latex-editor/issues/new?template=bug_report.yml',
    'https://github.com:444/joe-p-anderson/latex-editor/issues/new?template=bug_report.yml',
    'https://github.com/someone-else/latex-editor/issues/new?template=bug_report.yml',
    'http://github.com/joe-p-anderson/latex-editor/issues/new?template=bug_report.yml',
    'https://github.com.evil.com/joe-p-anderson/latex-editor/issues/new?template=bug_report.yml',
    'file:///C:/Windows/System32/calc.exe',
    'not a url',
  ])('leave out %s', (url) => {
    expect(isReportUrl(url)).toBe(false)
  })
})
