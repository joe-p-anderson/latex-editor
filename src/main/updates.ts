// The update controller: an installed endleaf checks GitHub Releases at launch
// and every 4 hours, downloads in the background, and tells the renderer when
// an update is ready. It takes the updater and a scheduler, so tests pass fakes
// for electron-updater's autoUpdater and the clock.

/** The parts of electron-updater's autoUpdater the controller uses. */
export interface Updater {
  autoDownload: boolean
  autoInstallOnAppQuit: boolean
  checkForUpdates(): Promise<unknown>
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void
  on(event: string, listener: (...args: any[]) => void): unknown
}

/** Runs `fn` every `ms`; the returned function stops it. */
export interface Scheduler {
  every(ms: number, fn: () => void): () => void
}

export interface UpdateControllerOptions {
  updater: Updater
  scheduler: Scheduler
  /** Only an installed copy updates itself; running from source never checks. */
  packaged: boolean
  onReady(info: { version: string; notesUrl: string }): void
  /** Runs the window's close flow, which offers to save unsaved files: true when it may close. */
  confirmClose(): Promise<boolean>
  /** Closes the vault the normal way before the installer takes over. */
  beforeInstall(): Promise<void>
  log(...args: unknown[]): void
}

/** The repo's releases; the update toast's What's new opens one, and only these pages may open. */
export const RELEASES = 'https://github.com/joe-p-anderson/latex-editor/releases'
export const releaseNotesUrl = (version: string): string => `${RELEASES}/tag/v${version}`
/** One of the repo's release pages (…/releases/tag/v<version>), and nothing else under it. */
export const isReleasePage = (url: string): boolean => /^v[\w.-]+$/.test(url.startsWith(`${RELEASES}/tag/`) ? url.slice(`${RELEASES}/tag/`.length) : '')

export const CHECK_EVERY_MS = 4 * 60 * 60 * 1000

export type UpdateState = 'idle' | 'checking' | 'downloading' | 'ready'

export class UpdateController {
  private current: UpdateState = 'idle'

  constructor(private readonly opts: UpdateControllerOptions) {
    const { updater } = opts
    updater.on('checking-for-update', () => (this.current = 'checking'))
    updater.on('update-not-available', () => (this.current = 'idle'))
    updater.on('update-available', () => (this.current = 'downloading'))
    updater.on('update-downloaded', (info: { version: string }) => {
      this.current = 'ready'
      opts.onReady({ version: info.version, notesUrl: releaseNotesUrl(info.version) })
    })
    // Offline, GitHub down, a broken download: logged, and the next check tries again.
    updater.on('error', (err: unknown) => {
      if (this.current !== 'ready') this.current = 'idle'
      opts.log('Update check failed:', err)
    })
  }

  get state(): UpdateState {
    return this.current
  }

  /** Checks now and every 4 hours; does nothing when running from source. */
  start(): void {
    if (!this.opts.packaged) return
    this.opts.updater.autoDownload = true
    // An update that is ready installs whenever endleaf quits, Restart or not.
    this.opts.updater.autoInstallOnAppQuit = true
    void this.check()
    this.opts.scheduler.every(CHECK_EVERY_MS, () => void this.check())
  }

  /**
   * The toast's Restart: runs the close flow, and if the student lets the
   * window close, closes the vault and installs silently, relaunching endleaf
   * after. Cancelled, nothing changes: the update still installs on quit.
   */
  async restart(): Promise<void> {
    if (this.current !== 'ready') return
    if (!(await this.opts.confirmClose())) return
    await this.opts.beforeInstall()
    this.opts.updater.quitAndInstall(true, true)
  }

  /**
   * Checks GitHub Releases once, unless a check or download is under way or
   * an update is already ready. A failure has been logged (by the updater's
   * error event); the automatic checks report nothing more. A manual check
   * (Help → Check for Updates…) can build on the result.
   */
  async check(): Promise<'checked' | 'busy' | 'failed'> {
    if (this.current !== 'idle') return 'busy'
    try {
      await this.opts.updater.checkForUpdates()
      return 'checked'
    } catch {
      this.current = 'idle'
      return 'failed'
    }
  }
}
