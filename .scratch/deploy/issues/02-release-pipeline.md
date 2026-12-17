# 02: Release pipeline

Spec: [../spec.md](../spec.md) (Packaging, Release pipeline, Docs).

**What to build:** Pushing a `v*` tag builds the Windows installer on GitHub Actions and uploads it, with its update feed, to a draft GitHub release on `joe-p-anderson/latex-editor`. Students see nothing until the developer writes the notes and publishes the draft. The README explains how to release, and has a short install guide to paste into the course LMS.

**Blocked by:** None (can start immediately)

**Status:** resolved

- [ ] electron-builder publishes to GitHub (`joe-p-anderson/latex-editor`), so a build writes `latest.yml` and a blockmap beside the installer.
- [ ] The portable target is removed. The per-user NSIS installer (x64) is the only Windows target. No code signing.
- [ ] `package.json`'s version is 0.2.0.
- [ ] A GitHub Actions workflow runs on pushing a tag matching `v*`, on `windows-latest` with Node 22. It:
  - fails if the tag without its `v` doesn't match `package.json`'s version;
  - installs dependencies and runs the unit tests;
  - builds with electron-vite;
  - runs electron-builder for Windows with publishing on, using the workflow's own `GITHUB_TOKEN` with write permission on repo contents.
- [ ] The release is created as a draft (electron-builder's default) and holds the installer, `latest.yml` and the blockmap.
- [ ] The README's packaging section has the release steps: bump the version, commit, tag `v<version>`, push the tag, wait for the draft, write the notes, publish. It no longer mentions the portable exe.
- [ ] The README has a student install guide for the LMS:
  1. install MiKTeX;
  2. download the installer from `https://github.com/joe-p-anderson/latex-editor/releases/latest`;
  3. on the SmartScreen warning, click **More info → Run anyway**.
- [ ] Checked by pushing a throwaway tag on a branch, or by reading the workflow carefully, that a mismatched tag fails before building. Delete any test draft release afterwards.

## Comments

Resolved on the `deploy` branch in fc6c930, 882bd25, cac4dff. Real-updater and release behaviour is left to ticket 05.
