// endleaf's GitHub repository: the issue forms and the release pages the app
// opens live here. electron-builder.yml's publish block names the same repo.

export const REPO_OWNER = 'joe-p-anderson'
export const REPO_NAME = 'latex-editor'
export const REPO = `https://github.com/${REPO_OWNER}/${REPO_NAME}`

/**
 * `url` as a page of the repo: its path under REPO (e.g. "issues/new") and its
 * query. Null for anything else, including a URL with a user name, a port or
 * a fragment, which the app never builds.
 */
export function repoPage(url: string): { path: string; params: URLSearchParams } | null {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return null
  }
  if (u.origin !== 'https://github.com' || u.username || u.password || u.hash) return null
  const prefix = `/${REPO_OWNER}/${REPO_NAME}/`
  if (!u.pathname.startsWith(prefix)) return null
  return { path: u.pathname.slice(prefix.length), params: u.searchParams }
}
