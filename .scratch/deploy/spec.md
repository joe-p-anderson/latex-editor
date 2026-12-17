# Installer, auto-update and issue reporting

Status: resolved (05 is ready-for-human)

## Problem Statement

endleaf can be built into an installer on the developer's machine, but there is no way to get it to students and keep it current. A student who installs a build keeps that version until someone hands them a new file, so bug fixes never reach them. The installer is unsigned, so Windows warns about it, and nothing tells the student what to do.

Reporting problems is hard too. Help → Report an Issue opens a blank GitHub issue, which needs a GitHub account that most physics students don't have. It also mixes bugs and feature ideas into one unstructured box. Nothing warns students that GitHub issues are public.

## Solution

Releases are published to GitHub Releases on the public `joe-p-anderson/latex-editor` repo. Pushing a version tag runs a GitHub Actions job that builds the Windows installer and uploads it, with its update feed, to a **draft** release. The developer writes the release notes and publishes it. Students download the first install from the repo's `releases/latest` page, linked from the course LMS. After that, endleaf updates itself.

endleaf checks for updates at launch and every few hours, and downloads any update in the background. When one is ready, a toast says so, with **Restart** and **What's new**. Restart goes through the normal close path, so the student is asked about unsaved files first. If they cancel, or never click Restart, the update installs the next time endleaf quits. Help → Check for Updates… runs a check on demand and reports what it found.

The Help menu gets three ways to report something:

- **Report a Bug…** opens a GitHub bug-report form with the version and OS already filled in.
- **Request a Feature…** opens a GitHub feature-request form.
- **Email a Report…** opens the student's mail app with a report template, the version and the OS filled in. The To: field is left for the student to fill in, because no address is built into the app.

Both GitHub forms warn that issues are public, accept optional attachments (a `.tex` file or build log), and point students without an account to Help → Email a Report.

## User Stories

1. As a student, I want to download endleaf from one stable link posted in my course LMS, so that I always get the newest version without hunting for files.
2. As a student, I want the installer to install just for me without admin rights, so that I can install it on my own laptop.
3. As a student, I want to be told how to get past the Windows SmartScreen warning, so that I'm not scared off by an unsigned installer.
4. As a student, I want endleaf to check for updates on its own, so that I get bug fixes without doing anything.
5. As a student, I want updates to download in the background, so that my work isn't interrupted.
6. As a student, I want to be told when an update is ready, so that I can choose when to restart.
7. As a student, I want Restart to ask about my unsaved files, so that updating never loses my work.
8. As a student, I want to cancel the restart and keep working, so that an update never forces me to stop mid-thought.
9. As a student who never clicks Restart, I want the update to install when I next quit, so that I stay current anyway.
10. As a student, I want a What's new link in the update toast, so that I can see what changed.
11. As a student, I want Help → Check for Updates…, so that I can get a fix my instructor just announced without waiting.
12. As a student who checks for updates by hand, I want to be told when I'm already up to date, so that I know the check ran.
13. As a student who checks for updates by hand while offline, I want a plain message saying the check failed, so that I'm not left guessing.
14. As a student, I want automatic checks that fail (offline, GitHub down) to stay silent, so that I'm not nagged by errors I can't fix.
15. As a student, I want endleaf to keep my settings, vaults and recovered unsaved work across updates, so that updating is safe.
16. As a student with a GitHub account, I want Help → Report a Bug… to open a form that already has my version and OS filled in, so that reporting takes less effort.
17. As a student, I want the bug form to ask what happened, what I expected and how to reproduce it, so that I know what's useful to write.
18. As a student, I want to attach my `.tex` file or build log to a bug report, so that the developer can reproduce the problem.
19. As a student, I want a clear warning that GitHub issues are public, so that I don't post grades, names or work I want kept private.
20. As a student, I want Help → Request a Feature… to open a separate feature form, so that my idea isn't treated as a bug.
21. As a student without a GitHub account, I want Help → Email a Report…, so that I can still report a problem.
22. As a student emailing a report, I want the version, OS and a short template already in the email, so that I only have to describe the problem and add the address.
23. As a student who lands on a GitHub form without an account, I want the form to tell me about Help → Email a Report…, so that I know there's another way.
24. As the developer, I want pushing a `v*` tag to build and upload the release automatically, so that releasing doesn't depend on my laptop.
25. As the developer, I want the release to wait as a draft until I publish it, so that I can write notes and check the files before students get it.
26. As the developer, I want the build to fail if the tag doesn't match the version in package.json, so that a mismatched release never ships.
27. As the developer, I want the unit tests to run before the release build, so that a broken build doesn't reach students.
28. As the developer, I want bug and feature reports to arrive with labels, so that I can triage them quickly.
29. As the developer, I want the reports to include the version and OS, so that I know which build a problem is in.
30. As the developer, I want auto-update switched off in development, so that running from source never tries to update itself.
31. As the developer, I want written release steps in the repo, so that I can follow them each time.
32. As the developer, I want to test the update path end to end (v0.2.0 → v0.2.1) before posting the link, so that students' first install can really update.

## Implementation Decisions

**Packaging**

- Windows x64 only. The NSIS per-user installer is the only target, and the portable target is removed, because `electron-updater` can't update a portable exe.
- `electron-builder`'s publish config points at GitHub (`joe-p-anderson/latex-editor`), so a build writes `latest.yml` and a blockmap beside the installer, and differential downloads work.
- Builds are not code-signed.
- No TeX distribution is bundled. The existing no-TeX card covers a missing MiKTeX.
- The first student release is **v0.2.0**. `package.json`'s version is bumped to match.

**Release pipeline**

- A GitHub Actions workflow runs on pushing a tag matching `v*`, on `windows-latest` with Node 22. It installs dependencies, runs the unit tests, builds with electron-vite, then runs electron-builder for Windows with publishing on, using the workflow's own `GITHUB_TOKEN` (with permission to write repo contents).
- electron-builder uploads to a **draft** release, which is its default. `electron-updater` ignores draft releases, so students see nothing until the developer publishes the draft.
- Before building, the job fails if the tag (without its `v`) isn't the same as `package.json`'s version.
- Actions minutes are free on public repos, so there's no cost.

**Update controller (main process)**

- `electron-updater` is a runtime dependency, listed under package.json `dependencies`, because it runs in the main process.
- A new main-process **update controller** owns the update flow. It takes an updater interface (check, download events, quit-and-install, auto-install-on-quit flag), so tests can pass a fake instead of `electron-updater`'s `autoUpdater`. It also takes a clock or scheduler for the periodic checks.
- It is inactive when the app isn't packaged (development, and the e2e tests).
- States: idle → checking → downloading → ready. Errors go back to idle. A failed **automatic** check is only logged. A failed **manual** check is reported to the renderer.
- It checks at launch and then every 4 hours. Downloads start automatically. Install-on-quit is on, so an update that is ready installs whenever endleaf quits.
- When an update is ready, the controller tells the renderer the new version and the release's notes URL (`…/releases/tag/v<version>`).
- **Restart** asks the renderer to run the existing close flow, the same one `window:close-requested` uses, which offers to save unsaved files. If the renderer confirms, the controller quits and installs, then relaunches endleaf. If the renderer cancels, nothing changes: the update stays ready and installs on the next quit.
- Quitting to install must still close the vault the normal way, so deletes nobody undid still go to the OS trash.
- The preload API gains: `checkForUpdates()` (manual check, resolving to up-to-date, downloading or failed), `restartToUpdate()`, and an `onUpdateReady` subscription.

**Renderer**

- The update toast uses the existing toast. It reads "endleaf ⟨version⟩ is ready." with **Restart** and **What's new**. It is a passing note, not a first-time hint, and it can be dismissed. Dismissing it doesn't cancel install-on-quit.
- A manual check's result appears as a short note: "endleaf is up to date (⟨version⟩)", "Downloading endleaf ⟨version⟩…" (followed by the ready toast), or "Couldn't check for updates. Are you online?"
- **What's new** and the report items open in the browser. The main process's allowlist of external URLs is widened to allow exactly: the repo's release pages, the two issue-form URLs, and `mailto:` URLs with an empty recipient.

**Help commands (command registry, per ADR-0001)**

- `help.reportIssue` is replaced by three commands, in this menu order after Show Hints Again: **Report a Bug…**, **Request a Feature…**, **Email a Report…**. **Check for Updates…** follows them, and About endleaf stays last.
- Keywords: Report a Bug (bug, issue, problem, github), Request a Feature (idea, suggestion, feature, github), Email a Report (email, mail, bug, no account), Check for Updates (update, version, upgrade).

**Report links (shared about module)**

- The about module's single `issueUrl` is replaced by three pure builders, each taking the version and OS from `AboutInfo`:
  - the bug-form URL: `issues/new?template=<bug form>` with its `version` and `os` fields filled in by field id;
  - the feature-form URL: `issues/new?template=<feature form>` with its `version` field filled in;
  - the mailto URL: an empty recipient, the subject "endleaf bug report", and a body with the same headings as the bug form (what happened and what you expected; steps to reproduce) plus `endleaf ⟨version⟩ on ⟨os⟩`.
- No other machine or personal data goes into any of them.

**GitHub issue forms**

- **Bug report** (label `bug`):
  - a public-repo warning at the top: "Issues are public. Don't include grades, names, or unsubmitted work you don't want others to see. No GitHub account? Use Help → Email a Report… in endleaf.";
  - required fields: what happened; what you expected; steps to reproduce;
  - an optional attachments area for a `.tex` file, build log or screenshot (GitHub's drag-and-drop attachments);
  - `version` and `os` fields, filled in by the app.
- **Feature request** (label `enhancement`): the same warning, then what you'd like, what you're trying to do, an optional attachments area, and a `version` field.
- The template config keeps blank issues enabled for the developer. The two forms are what students see first.

**Docs**

- The README's packaging section gains the release steps: bump the version, tag and push, wait for the draft, write the notes, publish.
- It also gains a short student install guide for the LMS: install MiKTeX, download from `releases/latest`, then **More info → Run anyway**.

## Testing Decisions

- Tests check behaviour seen from outside each module: the URLs and messages produced, the state the controller reports and the updater calls it makes. They never check its internal fields.
- **Report links:** extend the existing `about` tests. Cover the bug URL (form template, `version` and `os` filled in, no other params), the feature URL, and the mailto (empty recipient, subject, body containing the version, OS and template headings). Another test reads the two issue-form files from the repo and checks that every field id the app fills in exists in the matching form, so renaming a form field can't silently break the prefill.
- **Update controller:** a new test file with a fake updater and a fake clock. It covers:
  - the check at start and the periodic check;
  - download progress leading to ready, which tells the renderer the version and notes URL;
  - Restart confirmed by the close flow calls quit-and-install;
  - Restart cancelled leaves the update ready, with install-on-quit still on;
  - a failed automatic check stays silent;
  - a failed manual check reports failure;
  - a manual check when up to date reports up to date;
  - an unpackaged app never checks.

  Prior art: `unsaved.test.ts` and `hints.test.ts` (pure state objects tested directly).
- **Help commands:** extend `coreCommands.test.ts`. Check the three report commands and Check for Updates are registered in Help, in menu order, and that each runs its action. Prior art: that file's recorder of actions.
- **Release packaging:** no automated test. It is checked by hand: publish v0.2.0, install it, publish v0.2.1, and confirm that the installed app finds, downloads and installs it, and that both Restart and quit-to-install work. Do this before the link goes to students.

## Out of Scope

- macOS and Linux builds.
- Code signing, for now. Students click through SmartScreen on the first install.
- Bundling or installing MiKTeX or TeX Live.
- Lab machines and per-machine installs.
- An in-app report form posting through a proxy (no account needed), and any server.
- A beta or prerelease channel.
- A setting to turn automatic updates off.
- An in-app "What's new" panel after an update. The toast links to GitHub instead.
- Forced updates and minimum-version checks.
- Crash reporting and telemetry.

## Further Notes

- Steps only the developer can do:
  - write each release's notes and publish the draft;
  - run the v0.2.0 → v0.2.1 update check;
  - post the `releases/latest` link and install guide in the LMS.
- SmartScreen warns about each new unsigned installer until it builds a reputation. Auto-updates run the installer silently, so after the first install, students shouldn't see the warning again.
- Existing tests that use `issueUrl` and the `help.reportIssue` id will need updating.
- Decisions come from the grilling session on 2026-12-17. An earlier update plan for a different app (course-sandbox-gen) was not used.
