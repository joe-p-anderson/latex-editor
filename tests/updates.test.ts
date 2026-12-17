// The update controller (.scratch/deploy/spec.md, "Update controller"): checks
// at launch and every 4 hours, downloads in the background, and restarts to
// install only once the close flow has dealt with unsaved files.
import { EventEmitter } from 'node:events'
import { describe, expect, it } from 'vitest'
import { isReleasePage, UpdateController, type Scheduler, type Updater } from '../src/main/updates'

const HOUR = 60 * 60 * 1000

/** Stands in for electron-updater's autoUpdater: records calls, and the test plays its events. */
class FakeUpdater extends EventEmitter implements Updater {
  autoDownload = false
  autoInstallOnAppQuit = false
  checks = 0
  installs: [boolean | undefined, boolean | undefined][] = []
  /** What the next check does: find nothing, find a version, or fail. */
  next: { found: string } | 'nothing' | 'fail' = 'nothing'
  async checkForUpdates(): Promise<unknown> {
    this.checks++
    this.emit('checking-for-update')
    const next = this.next
    if (next === 'fail') {
      const err = new Error('net::ERR_INTERNET_DISCONNECTED')
      this.emit('error', err)
      throw err
    }
    if (next === 'nothing') this.emit('update-not-available', { version: '0.2.0' })
    else this.emit('update-available', { version: next.found })
    return null
  }
  /** What quitAndInstall does: start the installer, or fail the way electron-updater does (an error event) or by throwing. */
  install: 'ok' | 'error-event' | 'throw' = 'ok'
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void {
    this.installs.push([isSilent, isForceRunAfter])
    if (this.install === 'error-event') this.emit('error', new Error("No update filepath provided, can't quit and install"))
    if (this.install === 'throw') throw new Error('spawn EACCES')
  }
  /** The background download finishing. */
  downloaded(version: string): void {
    this.emit('update-downloaded', { version })
  }
}

/** A clock the test moves by hand. */
class FakeClock implements Scheduler {
  now = 0
  private readonly timers: { at: number; every: number; fn: () => void }[] = []
  every(ms: number, fn: () => void): void {
    this.timers.push({ at: this.now + ms, every: ms, fn })
  }
  advance(ms: number): void {
    const end = this.now + ms
    for (;;) {
      const due = this.timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0]
      if (!due) break
      this.now = due.at
      due.at += due.every
      due.fn()
    }
    this.now = end
  }
}

const flush = () => new Promise((r) => setTimeout(r, 0))

function setup(opts: { packaged?: boolean; confirm?: boolean; closeFails?: boolean } = {}) {
  const updater = new FakeUpdater()
  const clock = new FakeClock()
  const ready: { version: string; notesUrl: string }[] = []
  const logged: unknown[] = []
  const events: string[] = []
  const controller = new UpdateController({
    updater,
    scheduler: clock,
    packaged: opts.packaged ?? true,
    onReady: (info) => ready.push(info),
    confirmClose: async () => (events.push('asked'), opts.confirm ?? true),
    beforeInstall: async () => {
      if (opts.closeFails) throw new Error('EBUSY')
      events.push('vault closed')
    },
    installFailed: async () => void events.push('vault reopened'),
    log: (...args) => logged.push(args),
  })
  return { updater, clock, controller, ready, logged, events }
}

describe('UpdateController', () => {
  it('checks for updates when it starts', async () => {
    const { updater, controller } = setup()
    controller.start()
    await flush()
    expect(updater.checks).toBe(1)
  })

  it('checks again every 4 hours', async () => {
    const { updater, clock, controller } = setup()
    controller.start()
    await flush()
    clock.advance(4 * HOUR - 1)
    await flush()
    expect(updater.checks).toBe(1)
    clock.advance(1)
    await flush()
    expect(updater.checks).toBe(2)
    clock.advance(8 * HOUR)
    await flush()
    expect(updater.checks).toBe(4)
  })

  it('downloads a found update on its own, then tells the renderer its version and notes', async () => {
    const { updater, controller, ready } = setup()
    updater.next = { found: '0.2.1' }
    controller.start()
    await flush()
    expect(updater.autoDownload).toBe(true)
    expect(updater.autoInstallOnAppQuit).toBe(true)
    expect(controller.state).toBe('downloading')
    expect(ready).toEqual([])
    updater.downloaded('0.2.1')
    expect(controller.state).toBe('ready')
    expect(ready).toEqual([{ version: '0.2.1', notesUrl: 'https://github.com/joe-p-anderson/latex-editor/releases/tag/v0.2.1' }])
  })

  it('goes back to idle when nothing newer is out', async () => {
    const { controller } = setup()
    controller.start()
    await flush()
    expect(controller.state).toBe('idle')
  })

  it('only logs a failed automatic check, and tries again at the next one', async () => {
    const { updater, clock, controller, ready, logged } = setup()
    updater.next = 'fail'
    controller.start() // an unhandled rejection here would fail the run
    await flush()
    expect(controller.state).toBe('idle')
    expect(ready).toEqual([])
    expect(logged.length).toBeGreaterThan(0)
    updater.next = { found: '0.2.1' }
    clock.advance(4 * HOUR)
    await flush()
    expect(controller.state).toBe('downloading')
  })

  async function readyUpdate(opts: { confirm?: boolean; closeFails?: boolean } = {}) {
    const s = setup(opts)
    s.updater.next = { found: '0.2.1' }
    s.controller.start()
    await flush()
    s.updater.downloaded('0.2.1')
    return s
  }

  it('Restart asks the close flow first, closes the vault, then quits, installs and relaunches', async () => {
    const { updater, controller, events } = await readyUpdate({ confirm: true })
    expect(await controller.restart()).toBe('installing')
    expect(events).toEqual(['asked', 'vault closed'])
    expect(updater.installs).toEqual([[true, true]])
  })

  it.each(['error-event', 'throw'] as const)('Restart whose installer fails to start (%s) reopens the vault, logs and reports it, and stays ready', async (how) => {
    const { updater, controller, events, logged } = await readyUpdate({ confirm: true })
    updater.install = how
    expect(await controller.restart()).toBe('failed')
    expect(events).toEqual(['asked', 'vault closed', 'vault reopened'])
    expect(logged.length).toBeGreaterThan(0)
    expect(controller.state).toBe('ready')
  })

  it('Restart that cannot close the vault puts it back and does not install', async () => {
    const { updater, controller, events } = await readyUpdate({ confirm: true, closeFails: true })
    expect(await controller.restart()).toBe('failed')
    expect(events).toEqual(['asked', 'vault reopened'])
    expect(updater.installs).toEqual([])
  })

  it('Restart cancelled by the close flow leaves the update ready to install on quit', async () => {
    const { updater, controller, events } = await readyUpdate({ confirm: false })
    expect(await controller.restart()).toBe('cancelled')
    expect(events).toEqual(['asked'])
    expect(updater.installs).toEqual([])
    expect(controller.state).toBe('ready')
    expect(updater.autoInstallOnAppQuit).toBe(true)
  })

  it('Restart does nothing until an update is ready', async () => {
    const { updater, controller, events } = setup()
    controller.start()
    await flush()
    await controller.restart()
    expect(events).toEqual([])
    expect(updater.installs).toEqual([])
  })

  it('stops checking once an update is ready', async () => {
    const { updater, clock } = await readyUpdate()
    clock.advance(12 * HOUR)
    await flush()
    expect(updater.checks).toBe(1)
  })

  it('never checks when running from source', async () => {
    const { updater, clock, controller } = setup({ packaged: false })
    controller.start()
    clock.advance(24 * HOUR)
    await flush()
    expect(updater.checks).toBe(0)
    expect(controller.state).toBe('idle')
  })
})

describe('UpdateController.checkNow (Help → Check for Updates…)', () => {
  it('reports up to date, with the version, when nothing newer is out', async () => {
    const { updater, controller } = setup()
    expect(await controller.checkNow()).toEqual({ kind: 'up-to-date', version: '0.2.0' })
    expect(updater.checks).toBe(1)
    expect(controller.state).toBe('idle')
  })

  it('reports the version it is downloading when it finds an update, then tells the renderer when ready', async () => {
    const { updater, controller, ready } = setup()
    updater.next = { found: '0.2.1' }
    expect(await controller.checkNow()).toEqual({ kind: 'downloading', version: '0.2.1' })
    expect(updater.autoDownload).toBe(true)
    updater.downloaded('0.2.1')
    expect(ready.map((r) => r.version)).toEqual(['0.2.1'])
  })

  it('reports a failure, unlike an automatic check', async () => {
    const { updater, controller } = setup()
    updater.next = 'fail'
    expect(await controller.checkNow()).toEqual({ kind: 'failed' })
    expect(controller.state).toBe('idle')
  })

  it('reports a download already running instead of checking again', async () => {
    const { updater, controller } = setup()
    updater.next = { found: '0.2.1' }
    controller.start()
    await flush()
    expect(await controller.checkNow()).toEqual({ kind: 'downloading', version: '0.2.1' })
    expect(updater.checks).toBe(1)
  })

  it('reports an update already ready instead of checking again', async () => {
    const { updater, controller } = setup()
    updater.next = { found: '0.2.1' }
    controller.start()
    await flush()
    updater.downloaded('0.2.1')
    expect(await controller.checkNow()).toEqual({ kind: 'ready', version: '0.2.1', notesUrl: 'https://github.com/joe-p-anderson/latex-editor/releases/tag/v0.2.1' })
    expect(updater.checks).toBe(1)
  })

  it('waits for an automatic check under way and reports what it found', async () => {
    const { updater, controller } = setup()
    let finish!: () => void
    updater.checkForUpdates = async () => {
      updater.checks++
      updater.emit('checking-for-update')
      await new Promise<void>((r) => (finish = r))
      updater.emit('update-not-available', { version: '0.2.0' })
      return null
    }
    controller.start()
    const manual = controller.checkNow()
    finish()
    expect(await manual).toEqual({ kind: 'up-to-date', version: '0.2.0' })
    expect(updater.checks).toBe(1)
  })

  it('says updates are only checked in the installed app when running from source', async () => {
    const { updater, controller } = setup({ packaged: false })
    expect(await controller.checkNow()).toEqual({ kind: 'unpackaged' })
    expect(updater.checks).toBe(0)
  })
})

describe('isReleasePage', () => {
  it("allows the repo's release pages and nothing else", () => {
    expect(isReleasePage('https://github.com/joe-p-anderson/latex-editor/releases/tag/v0.2.1')).toBe(true)
    expect(isReleasePage('https://github.com/joe-p-anderson/latex-editor/releases/tag/v0.3.0-beta.1')).toBe(true)
    expect(isReleasePage('https://github.com/joe-p-anderson/latex-editor/releases')).toBe(false)
    expect(isReleasePage('https://github.com/joe-p-anderson/latex-editor/releases/tag/v0.2.1/../../../settings')).toBe(false)
    expect(isReleasePage('https://github.com/joe-p-anderson/latex-editor/releases/tag/v0.2.1?x=1')).toBe(false)
    expect(isReleasePage('https://github.com/someone-else/latex-editor/releases/tag/v0.2.1')).toBe(false)
  })

  it.each([
    'https://someone@github.com/joe-p-anderson/latex-editor/releases/tag/v0.2.1',
    'https://github.com:444/joe-p-anderson/latex-editor/releases/tag/v0.2.1',
    'http://github.com/joe-p-anderson/latex-editor/releases/tag/v0.2.1',
    'https://github.com/joe-p-anderson/latex-editor/releases/tag/v0.2.1#x',
    'https://github.com/joe-p-anderson/latex-editor/releases/tag/v0.2.1/',
    'https://github.com/joe-p-anderson/latex-editor/releases/tag/0.2.1',
    'not a url',
  ])('leaves out %s', (url) => {
    expect(isReleasePage(url)).toBe(false)
  })
})
