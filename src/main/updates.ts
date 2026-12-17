// The update controller: an installed endleaf checks GitHub Releases at launch
// and every 4 hours, downloads in the background, and tells the renderer when
// an update is ready. It takes the updater and a scheduler, so tests pass fakes
// for electron-updater's autoUpdater and the clock.
import type { RestartOutcome, UpdateCheck } from '../shared/api'
import { REPO, repoPage } from '../shared/repo'

/** The parts of electron-updater's autoUpdater the controller uses. */
export interface Updater {
  autoDownload: boolean
  autoInstallOnAppQuit: boolean
  checkForUpdates(): Promise<unknown>
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void
  on(event: string, listener: (...args: any[]) => void): unknown
}

/** Runs `fn` every `ms`, for as long as endleaf runs. */
export interface Scheduler {
  every(ms: number, fn: () => void): void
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
  /** The installer didn't start: puts back what beforeInstall closed, so endleaf carries on. */
  installFailed(): Promise<void>
  log(...args: unknown[]): void
}

/** The repo's releases; the update toast's What's new opens one, and only these pages may open. */
export const RELEASES = `${REPO}/releases`
export const releaseNotesUrl = (version: string): string => `${RELEASES}/tag/v${version}`
/** One of the repo's release pages (…/releases/tag/v<version>), with no query, and nothing else under it. */
export function isReleasePage(url: string): boolean {
  const page = repoPage(url)
  return !!page && page.params.size === 0 && /^releases\/tag\/v[\w.-]+$/.test(page.path)
}

export const CHECK_EVERY_MS = 4 * 60 * 60 * 1000

export type UpdateState = 'idle' | 'checking' | 'downloading' | 'ready'

export class UpdateController {
  private current: UpdateState = 'idle'
  /** The version the last check or download named: the newest out, or the one coming. */
  private latest = ''
  /** Set while Restart starts the installer: the error electron-updater reports instead of throwing. */
  private installError: unknown = null
  private installing = false
  /** The check under way, so a manual check can wait for it. */
  private inFlight: Promise<'checked' | 'failed'> | null = null

  constructor(private readonly opts: UpdateControllerOptions) {
    const { updater } = opts
    updater.on('checking-for-update', () => (this.current = 'checking'))
    updater.on('update-not-available', (info?: { version?: string }) => {
      this.current = 'idle'
      if (info?.version) this.latest = info.version
    })
    updater.on('update-available', (info?: { version?: string }) => {
      this.current = 'downloading'
      if (info?.version) this.latest = info.version
    })
    updater.on('update-downloaded', (info: { version: string }) => {
      this.current = 'ready'
      this.latest = info.version
      opts.onReady({ version: info.version, notesUrl: releaseNotesUrl(info.version) })
    })
    // Offline, GitHub down, a broken download: logged, and the next check tries again.
    updater.on('error', (err: unknown) => {
      // While Restart starts the installer, an error means it didn't start; restart() logs it.
      if (this.installing) {
        this.installError ??= err ?? new Error("The installer didn't start")
        return
      }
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
    this.configure()
    void this.check()
    this.opts.scheduler.every(CHECK_EVERY_MS, () => void this.check())
  }

  /**
   * The toast's Restart: runs the close flow, and if the student lets the
   * window close, closes the vault and installs silently, relaunching endleaf
   * after. Cancelled, nothing changes: the update still installs on quit.
   * If the vault won't close or the installer won't start, the vault is put
   * back and endleaf carries on, with the update still ready.
   */
  async restart(): Promise<RestartOutcome> {
    if (this.current !== 'ready') return 'not-ready'
    if (!(await this.opts.confirmClose())) return 'cancelled'
    try {
      await this.opts.beforeInstall()
      // electron-updater reports a failure to start the installer as an error event, not a throw.
      this.installing = true
      this.installError = null
      try {
        this.opts.updater.quitAndInstall(true, true)
      } finally {
        this.installing = false
      }
      if (this.installError) throw this.installError
      return 'installing'
    } catch (err) {
      this.opts.log('Restart to update failed:', err)
      await this.opts.installFailed()
      return 'failed'
    }
  }

  /**
   * Checks GitHub Releases once, unless a check or download is under way or
   * an update is already ready. A failure has been logged (by the updater's
   * error event); the automatic checks report nothing more. A manual check
   * (Help → Check for Updates…) can build on the result.
   */
  async check(): Promise<'checked' | 'busy' | 'failed'> {
    if (this.current !== 'idle') return 'busy'
    const run = this.opts.updater.checkForUpdates().then(
      () => 'checked' as const,
      () => {
        this.current = 'idle'
        return 'failed' as const
      },
    )
    this.inFlight = run
    try {
      return await run
    } finally {
      if (this.inFlight === run) this.inFlight = null
    }
  }

  /**
   * Help → Check for Updates…: checks now and says what it found. A check
   * already under way is waited for; a download running or an update ready is
   * reported as it stands. Unlike the automatic checks, a failure is reported.
   */
  async checkNow(): Promise<UpdateCheck> {
    if (!this.opts.packaged) return { kind: 'unpackaged' }
    this.configure()
    // With a download running or an update ready there is nothing to check: report it as it stands.
    const checked = this.inFlight ?? (this.current === 'idle' ? this.check() : null)
    if ((await checked) === 'failed') return { kind: 'failed' }
    switch (this.current) {
      case 'downloading':
      case 'checking':
        return { kind: 'downloading', version: this.latest }
      case 'ready':
        return { kind: 'ready', version: this.latest, notesUrl: releaseNotesUrl(this.latest) }
      default:
        return { kind: 'up-to-date', version: this.latest }
    }
  }

  private configure(): void {
    this.opts.updater.autoDownload = true
    // An update that is ready installs whenever endleaf quits, Restart or not.
    this.opts.updater.autoInstallOnAppQuit = true
  }
}
