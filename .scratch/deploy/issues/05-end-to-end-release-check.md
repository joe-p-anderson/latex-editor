# 05: End-to-end release check

Spec: [../spec.md](../spec.md) (Testing Decisions: Release packaging; Further Notes).

**What to build:** A real check, before students get the link, that a student's first install can update itself. Release v0.2.0, install it the way a student would, release v0.2.1, and confirm that the installed app finds the update, downloads it and installs it through both paths. Then post the download link and install guide in the course LMS.

**Blocked by:** 01 (Bug, feature and email reports), 02 (Release pipeline), 03 (Automatic updates with the Restart toast), 04 (Help → Check for Updates…)

**Status:** ready-for-human

- [ ] Tag and push `v0.2.0`. The Actions job passes and leaves a draft with the installer, `latest.yml` and the blockmap. Write the notes and publish it.
- [ ] Download the installer from `releases/latest` in a browser, get past SmartScreen (More info → Run anyway), and install it. endleaf 0.2.0 runs, and Help → About shows 0.2.0.
- [ ] Help → Check for Updates… says endleaf is up to date (0.2.0).
- [ ] Each Help report item opens the right thing:
  - Report a Bug… opens the bug form with 0.2.0 and the OS filled in;
  - Request a Feature… opens the feature form;
  - Email a Report… opens a filled-in email with a blank To:.
- [ ] Bump to 0.2.1, tag, push and publish.
- [ ] In the installed 0.2.0, with a file left unsaved:
  - Check for Updates… finds 0.2.1;
  - the Restart toast appears, and What's new opens the 0.2.1 release page;
  - Restart asks about the unsaved file, and Cancel keeps endleaf open.
- [ ] Quit endleaf. On the next launch, Help → About shows 0.2.1 (the install-on-quit path).
- [ ] Optionally, repeat with a 0.2.2 to check the Restart → Save path relaunches straight into the new version.
- [ ] Settings, the last vault and recovered unsaved work survive the update.
- [ ] Post `https://github.com/joe-p-anderson/latex-editor/releases/latest` and the README's student install guide in the course LMS.
