# 04: Help → Check for Updates…

Spec: [../spec.md](../spec.md) (Update controller, Renderer, Help commands).

**What to build:** Help → Check for Updates… runs a check right away and says what it found. If endleaf is current, a note reads "endleaf is up to date (⟨version⟩)". If there's an update, a note reads "Downloading endleaf ⟨version⟩…", and the Restart toast from ticket 03 follows. If the check fails, a note reads "Couldn't check for updates. Are you online?". This lets a student get a fix their instructor just announced without waiting for the next automatic check.

**Blocked by:** 03 (Automatic updates with the Restart toast)

**Status:** resolved

- [ ] The update controller has a manual check that resolves to up-to-date, downloading or failed. Unlike automatic checks, a failed manual check is reported.
- [ ] A manual check while a download is already running, or an update is already ready, reports that state instead of starting a second check.
- [ ] The preload API gains `checkForUpdates()`.
- [ ] **Check for Updates…** is registered in the command registry under Help, after Email a Report… (or after Show Hints Again if ticket 01 hasn't landed) and before About endleaf, with the keywords update, version and upgrade. It appears in the Help menu and the command palette.
- [ ] In development (unpackaged), the command says updates are only checked in the installed app.
- [ ] Unit tests cover:
  - the controller: manual up to date, manual update found, manual failure reported, and manual check while ready;
  - the core commands: the command's place in Help and its action.

## Comments

Resolved on the `deploy` branch in 1f9e361, 0fb41d6, a6f6c2f. Real-updater and release behaviour is left to ticket 05.
