# 01: Bug, feature and email reports

Spec: [../spec.md](../spec.md) (Help commands, Report links, GitHub issue forms).

**What to build:** Help → Report an Issue… is replaced by three items. Report a Bug… opens a GitHub bug-report form with the version and OS already filled in. Request a Feature… opens a feature-request form with the version filled in. Email a Report… opens the student's mail app with a report template, the version and the OS filled in, and a blank To: field. Both GitHub forms warn that issues are public, accept optional attachments (a `.tex` file, build log or screenshot), and tell students without an account to use Help → Email a Report… in endleaf.

**Blocked by:** None (can start immediately)

**Status:** resolved

- [ ] The repo has two GitHub issue forms:
  - Bug report (label `bug`): what happened, what you expected, steps to reproduce (all required), optional attachments, and `version` and `os` fields;
  - Feature request (label `enhancement`): what you'd like, what you're trying to do, optional attachments, and a `version` field.
- [ ] Both forms open with this warning: "Issues are public. Don't include grades, names, or unsubmitted work you don't want others to see. No GitHub account? Use Help → Email a Report… in endleaf." The template config keeps blank issues enabled.
- [ ] The shared about module's `issueUrl` is replaced by three pure builders:
  - the bug-form URL, with `version` and `os` filled in;
  - the feature-form URL, with `version` filled in;
  - the mailto URL, with an empty recipient, the subject "endleaf bug report", and a body with the bug form's headings plus `endleaf ⟨version⟩ on ⟨os⟩`.

  None of them includes any other data about the machine or the student.
- [ ] `help.reportIssue` is replaced by Report a Bug…, Request a Feature… and Email a Report…, registered in Help after Show Hints Again and before About endleaf, with the keywords the spec lists. They appear in the Help menu and the command palette.
- [ ] The main process's allowlist of external URLs allows the two form URLs and `mailto:` URLs with an empty recipient, and nothing new beyond those.
- [ ] Tests:
  - the about tests cover all three builders;
  - a test reads both form files and checks that every field id the app fills in exists in the matching form;
  - the core commands tests check the three items' order and actions.

  Existing tests that used `issueUrl` and `help.reportIssue` are updated.

## Comments

Resolved on the `deploy` branch in 7258e3c, cf250a1, 0fddcbf. Real-updater and release behaviour is left to ticket 05.
