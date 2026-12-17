# 03: Automatic updates with the Restart toast

Spec: [../spec.md](../spec.md) (Update controller, Renderer).

**What to build:** An installed endleaf checks GitHub Releases for updates at launch and every 4 hours, and downloads any update in the background. When one is ready, a toast reads "endleaf ⟨version⟩ is ready." with **Restart** and **What's new**. Restart goes through the normal close flow, so the student is asked about unsaved files first. If they cancel, they keep working and the update stays ready. An update that is ready installs whenever endleaf quits, whether or not Restart was clicked. Failed automatic checks stay silent. Running from source never checks.

**Blocked by:** None (can start immediately; tested with a fake updater)

**Status:** resolved

- [ ] `electron-updater` is added to package.json `dependencies`, because it runs in the main process.
- [ ] A new main-process **update controller** owns the update flow:
  - it takes an updater interface (check, download events, quit-and-install, auto-install-on-quit) and a scheduler, so tests can pass fakes;
  - its states are idle → checking → downloading → ready, and an error goes back to idle;
  - it is inactive when the app isn't packaged.
- [ ] It checks at launch and every 4 hours. Downloads start automatically, and install-on-quit is on. A failed automatic check is only logged.
- [ ] When an update is ready, the renderer gets the new version and the release notes URL (`…/releases/tag/v<version>`), and shows the update toast as a passing note that can be dismissed. Dismissing it doesn't cancel install-on-quit.
- [ ] **Restart** runs the existing close flow, the one `window:close-requested` uses. If it's confirmed, the controller quits and installs, then relaunches endleaf. If it's cancelled, nothing changes.
- [ ] Quitting to install still closes the vault the normal way, so pending deletes still go to the OS trash.
- [ ] **What's new** opens the release page in the browser. The external-URL allowlist allows the repo's release pages and nothing else new.
- [ ] The preload API gains `restartToUpdate()` and an `onUpdateReady` subscription.
- [ ] Unit tests with a fake updater and a fake clock cover:
  - the check at launch and the periodic check;
  - download leading to ready, which tells the renderer the version and notes URL;
  - Restart confirmed, which calls quit-and-install;
  - Restart cancelled, which leaves the update ready with install-on-quit still on;
  - a failed automatic check staying silent;
  - an unpackaged app never checking.

## Comments

Resolved on the `deploy` branch in ad13ab2, 92513d3, a6f6c2f. Real-updater and release behaviour is left to ticket 05.
