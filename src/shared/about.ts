// Help → About endleaf and the report items: what the main process tells the
// renderer about the app, and the report links built from it.

export interface AboutInfo {
  version: string
  electron: string
  chromium: string
  /** "Windows 10.0.19045 (x64)": the OS name, release and architecture only. */
  os: string
  /** The TeX distribution found, e.g. "MiKTeX 24.1"; null when none is installed. */
  tex: string | null
}

import { REPO, repoPage } from './repo'

export const ISSUES = `${REPO}/issues/new`

/** Where to get a TeX distribution: the no-TeX card links here, and the main process lets these open. */
export const TEX_DOWNLOADS = { miktex: 'https://miktex.org/download', texLive: 'https://tug.org/texlive/' } as const

type Prefill = Pick<AboutInfo, 'version' | 'os'>

/** The GitHub issue forms (in .github/ISSUE_TEMPLATE) and the field ids the app fills in. */
export const ISSUE_FORMS = {
  bug: { template: 'bug_report.yml', fields: ['version', 'os'] },
  feature: { template: 'feature_request.yml', fields: ['version'] },
} as const satisfies Record<string, { template: string; fields: readonly (keyof Prefill)[] }>

/** A form's link with its fields filled in from `info`; no other data about the machine or the student. */
function formUrl(form: (typeof ISSUE_FORMS)[keyof typeof ISSUE_FORMS], info: Prefill): string {
  const params = new URLSearchParams({ template: form.template })
  for (const f of form.fields) params.set(f, info[f])
  return `${ISSUES}?${params}`
}

/** Help → Report a Bug…: the bug-report form, with the version and OS filled in. */
export const bugReportUrl = (info: Prefill): string => formUrl(ISSUE_FORMS.bug, info)

/** Help → Request a Feature…: the feature-request form, with the version filled in. */
export const featureRequestUrl = (info: Prefill): string => formUrl(ISSUE_FORMS.feature, info)

/**
 * Help → Email a Report…: a new email with the bug form's headings, the
 * version and the OS. No recipient: no address is built into the app, so the
 * student fills it in. Encoded with %20, not +, which mail apps show as is.
 */
export function emailReportUrl(info: Prefill): string {
  const body = `What happened, and what did you expect?\n\n\nSteps to reproduce\n\n\n---\nendleaf ${info.version} on ${info.os}\n`
  return `mailto:?subject=${encodeURIComponent('endleaf bug report')}&body=${encodeURIComponent(body)}`
}

/** Whether `params` holds only keys from `allowed`, each at most once. */
function onlyParams(params: URLSearchParams, allowed: readonly string[]): boolean {
  const keys = [...params.keys()]
  return keys.every((k) => allowed.includes(k)) && new Set(keys).size === keys.length
}

/**
 * Whether `url` is one of the report links: one of the two issue forms with
 * nothing filled in but its own fields, or an email with no recipient (none
 * in the address, nor in to, cc or bcc) and only a subject and body. The main
 * process opens these and no other report links.
 */
export function isReportUrl(url: string): boolean {
  if (url.startsWith('mailto:')) {
    let u: URL
    try {
      u = new URL(url)
    } catch {
      return false
    }
    return u.pathname === '' && !u.hash && onlyParams(u.searchParams, ['subject', 'body'])
  }
  const page = repoPage(url)
  if (page?.path !== 'issues/new') return false
  const form = Object.values(ISSUE_FORMS).find((f) => f.template === page.params.get('template'))
  return !!form && onlyParams(page.params, ['template', ...form.fields])
}
