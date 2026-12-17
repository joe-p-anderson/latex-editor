// Fails unless the release tag (e.g. v0.2.0) names package.json's version.
// Run by .github/workflows/release.yml before anything is built:
//   node scripts/check-release-tag.mjs v0.2.0
import { readFileSync } from 'node:fs'

const tag = process.argv[2] ?? ''
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))

if (tag !== `v${version}`) {
  console.error(`::error::Tag "${tag}" doesn't match package.json's version ${version}. Tag v${version}, or bump the version.`)
  process.exit(1)
}
console.log(`Tag ${tag} matches package.json's version.`)
