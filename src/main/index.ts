import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, nativeTheme, net, protocol, shell } from 'electron'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, join, resolve, sep } from 'node:path'
import { release } from 'node:os'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { bibInfo } from './bibliography'
import { cacheDirFor, compile, compileDraft, compileSection, fullBuildReason, resolveRoot } from './compile'
import { discoverPaperOf, paperInfo } from './project'
import { importImage, saveImage } from './images'
import { openCopy, replaceCopy } from './gettingStarted'
import { editorContextFor, macrosFor } from './mathmacros'
import { appAppearance, appDefaultStarter, dismissHint, globalSnippets, globalTemplatesDir, loadSettings, migrateSettings, saveAppAppearance, saveSettings } from './settings'
import { searchVault } from './search'
import { addWord, misspelled, reloadWords, suggestions } from './spell'
import { startTouchpad, stopTouchpad } from './touchpad'
import { findTeX, texName } from './tex'
import { forward, inverse } from './synctex'
import { Vault } from './vault'
import { UnsavedStore } from './unsaved'
import { splitExt } from '../shared/paths'
import { holdsTex, makeVault, newVaultChoices } from './newvault'
import * as fileops from './fileops'
import { listStarters, startersFolder, useBuiltInStarters, writeStarter } from './starters'
import { PluginHost } from './plugins'
import { menuTemplate } from './menu'
import electronUpdater from 'electron-updater'
import { isReleasePage, UpdateController } from './updates'
import type { MenuBarMenu } from '../shared/menu'
import { isReportUrl, TEX_DOWNLOADS, type AboutInfo } from '../shared/about'
import type { SettingValues } from '../shared/plugin'
import { isImage } from '../shared/images'
import type { SearchOptions } from '../shared/search'
import { defaultStarter, type Starter } from '../shared/starters'
import { normalizeVaultAppearance, type AppAppearance, type PaletteId, type VaultAppearance } from '../shared/appearance'
import type { NewVaultPick, RecentVault, SectionTarget } from '../shared/api'

let win: BrowserWindow | null = null
let vault: Vault | null = null
// Set once the renderer has dealt with unsaved files, so the next close goes through.
let closeConfirmed = false
// Set once the vault has been closed for quitting, so before-quit doesn't close it again.
let released = false
const plugins = new PluginHost(() => win)
// Copies of unsaved buffers, put back after the window reloads or crashes.
let unsavedStore: UnsavedStore | null = null
const unsaved = () => (unsavedStore ??= new UnsavedStore(join(app.getPath('userData'), 'unsaved')))

// The window's (and so the taskbar's) icon: the open vault's palette logo, in
// the mid tier (24–64 px), dark or light to suit the taskbar. It keeps the
// last vault's palette while the welcome screen shows.
let iconPalette: PaletteId = 'bookbinders-blue'
let taskbarDark = true

/**
 * Whether the taskbar is dark. Windows themes apps and the taskbar
 * separately, and nativeTheme follows the apps' setting, so on Windows this
 * reads the taskbar's ("system") setting from the registry.
 */
async function readTaskbarDark(): Promise<boolean> {
  if (process.platform !== 'win32') return nativeTheme.shouldUseDarkColors
  const key = String.raw`HKCU\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize`
  const out = await promisify(execFile)('reg', ['query', key, '/v', 'SystemUsesLightTheme']).then(
    (r) => r.stdout,
    () => '',
  )
  const m = /SystemUsesLightTheme\s+REG_DWORD\s+0x(\d+)/.exec(out)
  return m ? m[1] === '0' : true // Windows' taskbar is dark unless set otherwise
}

function windowIcon(): Electron.NativeImage {
  const tone = taskbarDark ? 'dark' : 'light'
  return nativeImage.createFromPath(join(app.getAppPath(), 'endleaf-marbled-themes/icons', `${iconPalette}-${tone}-mid.ico`))
}
function updateIcon(palette = iconPalette): void {
  iconPalette = palette
  win?.setIcon(windowIcon())
}

/** Closes the open vault, sending any delete nobody undid to the OS trash. */
async function closeVault(): Promise<void> {
  if (!vault) return
  await fileops.releaseAll(vault, trash).catch(() => {})
  await vault.close()
}

async function openVault(root: string): Promise<Vault> {
  await closeVault()
  vault = new Vault(resolve(root), await globalTemplatesDir())
  await vault.load()
  vault.watch(async () => win?.webContents.send('tree-changed', await vault!.tree()))
  await plugins.open(vault)
  updateIcon(vault.appearance.palette)
  const recent = (await loadSettings()).recentVaults ?? []
  await saveSettings({
    lastVault: vault.root,
    recentVaults: [{ root: vault.root, opened: Date.now() }, ...recent.filter((r) => r.root !== vault!.root && r.root !== root)].slice(0, 8),
  })
  return vault
}

/** The vaults opened before that still exist, with their endpapers, for the welcome screen. */
async function recentVaults(): Promise<RecentVault[]> {
  const out: RecentVault[] = []
  for (const r of (await loadSettings()).recentVaults ?? []) {
    if (!(await stat(r.root).then((s) => s.isDirectory(), () => false))) continue
    const settings = await readFile(join(r.root, '.vault.json'), 'utf8').then(JSON.parse, () => ({}))
    const name = (typeof settings.name === 'string' && settings.name.trim()) || basename(r.root)
    out.push({ root: r.root, name, opened: r.opened, appearance: normalizeVaultAppearance(settings.appearance, basename(r.root)) })
  }
  return out
}

/**
 * New vault…'s folder picker. A folder that already holds .tex files opens as
 * an existing vault; any other comes back for the renderer to ask its name
 * and starter (then vault:make), with nothing written yet.
 */
async function newVault(): Promise<NewVaultPick | null> {
  const r = await dialog.showOpenDialog(win!, {
    title: 'Choose or make a folder for the new vault',
    buttonLabel: 'Make vault here',
    properties: ['openDirectory', 'createDirectory', 'promptToCreate'],
  })
  if (r.canceled || !r.filePaths[0]) return null
  const root = r.filePaths[0]
  if (await holdsTex(root)) return { kind: 'opened', vault: await (await openVault(root)).info() }
  return { kind: 'setup', root, ...(await newVaultChoices(root, await globalTemplatesDir(), await appDefaultStarter())) }
}

// The built-in starters: resources/starters/, from the repo in development and from the app when packaged.
useBuiltInStarters(join(app.getAppPath(), 'resources', 'starters'))

/** The bundled Getting-started vault, and where the student's copy of it goes. */
function gettingStartedPaths(): { bundled: string; target: string } {
  return {
    bundled: join(app.getAppPath(), 'resources', 'getting-started'),
    target: join(app.getPath('documents'), 'endleaf', 'Getting started'),
  }
}

/**
 * Moves a vault file into the global template library, asking before
 * replacing a file of the same name there. Returns where it went, or null
 * if the user said no.
 */
async function moveToGlobalTemplates(rel: string): Promise<string | null> {
  const v = requireVault()
  const from = v.abs(rel)
  const dir = await globalTemplatesDir()
  const to = join(dir, basename(from))
  if (await stat(to).then(() => true, () => false)) {
    const r = await dialog.showMessageBox(win!, {
      type: 'question',
      message: `${basename(from)} is already in the global template folder`,
      detail: `Replace it with the copy from this vault?\n\n${dir}`,
      buttons: ['Replace', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
    })
    if (r.response !== 0) return null
  }
  try {
    await rename(from, to)
  } catch {
    // rename can't cross drives: copy, then remove the original.
    await copyFile(from, to)
    await unlink(from)
  }
  return to
}

/** Lets the user pick a new global template folder, and uses it from now on. */
async function changeGlobalTemplates(): Promise<void> {
  const r = await dialog.showOpenDialog(win!, {
    title: 'Choose the global template folder',
    defaultPath: await globalTemplatesDir(),
    properties: ['openDirectory', 'createDirectory'],
  })
  if (r.canceled || !r.filePaths[0]) return
  await saveSettings({ templates: r.filePaths[0] })
  if (vault) {
    vault.globalTemplates = await globalTemplatesDir()
    win?.webContents.send('vault-changed', await vault.info())
  }
}

/**
 * Asks what to do with unsaved files before `action` (closing a tab,
 * quitting, opening another vault): save them, discard them, or cancel.
 */
async function askAboutUnsaved(files: string[], action: string): Promise<'save' | 'discard' | 'cancel'> {
  const one = files.length === 1
  const r = await dialog.showMessageBox(win!, {
    type: 'warning',
    message: one ? `Save changes to ${files[0].split('/').pop()} before ${action}?` : `Save changes to ${files.length} files before ${action}?`,
    detail: one ? "Your changes will be lost if you don't save them." : files.join('\n'),
    buttons: [one ? 'Save' : 'Save all', "Don't save", 'Cancel'],
    defaultId: 0,
    cancelId: 2,
    noLink: true,
  })
  return (['save', 'discard', 'cancel'] as const)[r.response]
}

function requireVault(): Vault {
  if (!vault) throw new Error('No vault open')
  return vault
}

ipcMain.handle('vault:open', async () => {
  const r = await dialog.showOpenDialog(win!, { title: 'Open vault folder', properties: ['openDirectory'] })
  if (r.canceled || !r.filePaths[0]) return null
  return (await openVault(r.filePaths[0])).info()
})
ipcMain.handle('vault:get', async () => vault?.info() ?? null)
ipcMain.handle('vault:recent', () => recentVaults())
ipcMain.handle('vault:forget', async (_e, root: string) => {
  const recent = (await loadSettings()).recentVaults ?? []
  await saveSettings({ recentVaults: recent.filter((r) => r.root !== root) })
})
ipcMain.handle('vault:set-name', (_e, name: string) => requireVault().saveName(name))
ipcMain.handle('vault:open-path', async (_e, root: string) => (await openVault(root)).info())
ipcMain.handle('vault:new', () => newVault())
ipcMain.handle('vault:make', async (_e, root: string, name: string, starter: string) => {
  const main = await makeVault(root, { name, starter }, await globalTemplatesDir())
  return { vault: await (await openVault(root)).info(), main }
})
ipcMain.handle('vault:getting-started', async () => {
  const { bundled, target } = gettingStartedPaths()
  const { changed } = await openCopy(bundled, target)
  return { vault: await (await openVault(target)).info(), changed }
})
ipcMain.handle('vault:getting-started-over', async () => {
  const { bundled, target } = gettingStartedPaths()
  const r = await dialog.showMessageBox(win!, {
    type: 'question',
    message: 'Start the Getting-started vault over?',
    detail: `Your copy, with your changes, goes to the ${process.platform === 'darwin' ? 'Trash' : 'Recycle Bin'}, and a fresh one takes its place.\n\n${target}`,
    buttons: ['Start over', 'Cancel'],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  })
  if (r.response !== 0) return null
  await closeVault() // stops the watcher, so the folder can go
  vault = null
  try {
    await replaceCopy(bundled, target, (abs) => shell.trashItem(abs))
  } catch (e) {
    await openVault(target) // the copy is still there: back to it, as the renderer still shows it
    throw e
  }
  return (await openVault(target)).info()
})
ipcMain.handle('vault:close', async () => {
  await closeVault()
  vault = null
  await plugins.open(null)
  await saveSettings({ lastVault: undefined })
})
ipcMain.handle('file:read', (_e, rel: string) => readFile(requireVault().abs(rel), 'utf8'))
ipcMain.handle('file:readOptional', (_e, rel: string) =>
  readFile(requireVault().abs(rel), 'utf8').catch((e) => {
    if (e?.code === 'ENOENT') return null
    throw e
  })
)
ipcMain.handle('snippets:global', () => globalSnippets())
ipcMain.handle('file:write', (_e, rel: string, text: string) => writeFile(requireVault().abs(rel), text, 'utf8'))
ipcMain.handle('file:rename', async (_e, from: string, to: string) => {
  const v = requireVault()
  if (await stat(v.abs(to)).then(() => true, () => false)) throw new Error(`${to} already exists`)
  await rename(v.abs(from), v.abs(to))
})
ipcMain.handle('file:trash', (_e, rel: string) => shell.trashItem(requireVault().abs(rel)))
const trash = (abs: string) => shell.trashItem(abs)
ipcMain.handle('file:create', (_e, rel: string, text: string) => fileops.createFile(requireVault(), rel, text))
ipcMain.handle('dir:create', (_e, rel: string) => fileops.createDir(requireVault(), rel))
ipcMain.handle('file:move', (_e, moves: { from: string; to: string }[]) => fileops.move(requireVault(), moves))
ipcMain.handle('file:copyIn', (_e, paths: string[], dirRel: string) => fileops.copyIn(requireVault(), paths, dirRel))
ipcMain.handle('file:delete', (_e, rels: string[]) => fileops.hold(requireVault(), rels))
ipcMain.handle('file:undelete', async (_e, token: string) => void (await fileops.restore(requireVault(), token)))
ipcMain.handle('file:release', (_e, token: string) => fileops.release(requireVault(), token, trash))
/** The New file dialog's starters: built in, the enabled plugins', and the template folders'. */
async function vaultStarters(vault: Vault): Promise<Starter[]> {
  const on = (await plugins.states()).filter((s) => s.enabled).map((s) => s.manifest)
  return listStarters(vault, on)
}
ipcMain.handle('starters:list', async () => {
  const vault = requireVault()
  const starters = await vaultStarters(vault)
  return { starters, preselect: defaultStarter(starters, vault.defaultStarter, await appDefaultStarter())?.id ?? null }
})
ipcMain.handle('starters:create', async (_e, id: string, rel: string, values: Record<string, string>) => {
  const vault = requireVault()
  const starter = (await vaultStarters(vault)).find((s) => s.id === id)
  if (!starter) throw new Error('That starter is no longer there')
  const filename = basename(rel)
  const auto = { date: new Date().toISOString().slice(0, 10), filename, basename: splitExt(filename)[0] }
  await writeStarter(vault, rel, starter, values, auto)
})
ipcMain.handle('starters:setVaultDefault', (_e, name: string | null) => requireVault().saveDefaultStarter(name))
ipcMain.handle('starters:openFolder', async (_e, source: Starter['source']) => {
  const folder = await startersFolder(requireVault(), source)
  if (!folder) throw new Error('No template folder')
  const err = await shell.openPath(folder)
  if (err) throw new Error(err)
})
ipcMain.handle('shell:reveal', (_e, rel: string) => {
  const abs = requireVault().abs(rel)
  shell.showItemInFolder(abs)
})
ipcMain.handle('shell:openFile', async (_e, rel: string) => {
  const abs = requireVault().abs(rel)
  const r = await dialog.showMessageBox(win!, {
    type: 'question',
    message: `Open ${basename(abs)} in its default app?`,
    detail: 'Endleaf can\'t show this kind of file itself.',
    buttons: ['Open', 'Cancel'],
    defaultId: 0,
    cancelId: 1,
  })
  if (r.response === 0) {
    const err = await shell.openPath(abs)
    if (err) throw new Error(err)
  }
})
// Dragging the compiled PDF out of the viewer into other apps, or opening it
// in the PDF app: the published copy in pdf/ when there is one (it has the
// real name), else the cache build.
function shareablePdf(pdf: string): string {
  const file = requireCompiledPdf(pdf)
  const published = join(requireVault().root, 'pdf', basename(file))
  return existsSync(published) ? published : file
}
ipcMain.on('pdf:drag', (e, pdf: string) => {
  e.sender.startDrag({ file: shareablePdf(pdf), icon: nativeImage.createFromPath(join(app.getAppPath(), 'resources', 'pdf-drag.png')) })
})
ipcMain.handle('pdf:open', async (_e, pdf: string) => {
  const err = await shell.openPath(shareablePdf(pdf))
  if (err) throw new Error(err)
})
ipcMain.handle('compile', (_e, rel: string) => compile(requireVault(), rel))
ipcMain.handle('compile:draft', (_e, rel: string, buffers: Record<string, string>) => compileDraft(requireVault(), rel, buffers))
ipcMain.handle('compile:section', async (_e, rel: string, buffers: Record<string, string>, target: SectionTarget, saving: boolean) => {
  const v = requireVault()
  const root = await resolveRoot(v, rel, buffers).catch(() => null)
  if (!root) return compileDraft(v, rel, buffers)
  const full = async (reason: string) => {
    const r = Object.keys(buffers).length ? await compileDraft(v, rel, buffers) : await compile(v, rel)
    return r && { ...r, fullReason: reason }
  }
  if (saving) {
    const text = buffers[rel] ?? (await readFile(v.abs(rel), 'utf8').catch(() => ''))
    const reason = await fullBuildReason(v, root, rel, text)
    if (reason) return full(reason)
  }
  return (await compileSection(v, rel, buffers, target.unit, target.start, target.label)) ?? full("The paper hasn't been built in full yet")
})
/** Only PDFs the compiler produced (in .texcache), never arbitrary files. */
function requireCompiledPdf(abs: string): string {
  const cache = join(requireVault().root, '.texcache') + sep
  if (!resolve(abs).startsWith(cache) || !abs.endsWith('.pdf')) throw new Error('Not a compiled PDF')
  return abs
}

ipcMain.handle('pdf:read', async (_e, abs: string) => new Uint8Array(await readFile(requireCompiledPdf(abs))))
ipcMain.handle('synctex:forward', (_e, pdf: string, rel: string, line: number) =>
  forward(requireCompiledPdf(pdf), requireVault().abs(rel), line),
)
ipcMain.handle('synctex:inverse', async (_e, pdf: string, page: number, x: number, y: number) => {
  const hit = await inverse(requireCompiledPdf(pdf), page, x, y)
  return hit && { file: requireVault().rel(hit.file) ?? hit.file, line: hit.line }
})
// Macros for previewing math in `rel`: those of the document it belongs to.
ipcMain.handle('images:list', async () => (await requireVault().files()).filter(isImage))
ipcMain.handle('images:import', (_e, source: string) => importImage(requireVault(), source))
ipcMain.handle('images:save', (_e, name: string, bytes: Uint8Array) => saveImage(requireVault(), name, bytes))
ipcMain.handle('templates:move', (_e, rel: string) => moveToGlobalTemplates(rel))
// Credit links (e.g. Detexify's), the no-TeX card's downloads, Help's report links (the two issue forms, an email with no recipient) and the update toast's What's new (a release page) open in the browser; only these.
ipcMain.handle('open-external', (_e, url: string) => {
  const allowed =
    /^https:\/\/(detexify\.kirelabs\.org|github\.com\/kirel\/detexify)/.test(url) ||
    Object.values(TEX_DOWNLOADS).some((u) => url.startsWith(u)) ||
    isReportUrl(url) ||
    isReleasePage(url)
  if (allowed) shell.openExternal(url)
})
// Which TeX builds use (null without one): the renderer asks at launch and on Check again.
ipcMain.handle('tex:detect', () => findTeX())
const OS_NAMES: Partial<Record<NodeJS.Platform, string>> = { win32: 'Windows', darwin: 'macOS', linux: 'Linux' }
ipcMain.handle(
  'app:about',
  async (): Promise<AboutInfo> => ({
    version: app.getVersion(),
    electron: process.versions.electron,
    chromium: process.versions.chrome,
    os: `${OS_NAMES[process.platform] ?? process.platform} ${release()} (${process.arch})`,
    // The distribution Help → About names ("MiKTeX 24.4"); null shows "none found".
    tex: texName(await findTeX()),
  }),
)
// Trackpad tracing: absolute finger positions while the symbol pad traces.
ipcMain.handle('touchpad:start', async () => {
  try {
    return { ok: true, ...(await startTouchpad((ev) => win?.webContents.send('touchpad:event', ev))) }
  } catch (e) {
    return { ok: false, error: (e as Error).message }
  }
})
ipcMain.handle('touchpad:stop', () => stopTouchpad())
ipcMain.handle('spell:check', (_e, words: string[]) => misspelled(requireVault(), words))
ipcMain.handle('spell:suggest', (_e, word: string) => suggestions(requireVault(), word))
ipcMain.handle('spell:add', (_e, word: string) => addWord(requireVault(), word))
ipcMain.handle('spell:reload', () => reloadWords(requireVault()))
// The renderer remembers whether spelling is on; the menu's tick follows it
// (and survives the menu being rebuilt for plugin commands).
let spellChecked = true
ipcMain.handle('menu:set-spellcheck', (_e, on: boolean) => {
  spellChecked = on
  const item = Menu.getApplicationMenu()?.getMenuItemById('spellcheck')
  if (item) item.checked = on
})
ipcMain.handle('search:run', (_e, query: string, opts: SearchOptions, overrides: Record<string, string>) =>
  searchVault(requireVault(), query, opts, overrides),
)
ipcMain.handle('dialog:unsaved', (_e, files: string[], action: string) => askAboutUnsaved(files, action))
ipcMain.handle('unsaved:keep', (_e, root: string, buffers: Record<string, string>) => unsaved().write(root, buffers))
ipcMain.handle('unsaved:recover', (_e, root: string) => unsaved().read(root))
ipcMain.handle('window:close', () => {
  closeConfirmed = true
  win?.close()
})
/**
 * Restart to update, once the renderer has dealt with unsaved files: lets the
 * window and app close without asking again, and closes the vault now, so
 * deletes nobody undid go to the OS trash before the installer runs.
 */
async function closeForUpdate(): Promise<void> {
  closeConfirmed = true
  released = true
  await closeVault()
}
/** The installer didn't start after closeForUpdate: closing asks again, and the vault opens again. */
async function reopenAfterFailedUpdate(): Promise<void> {
  closeConfirmed = false
  released = false
  if (vault) await openVault(vault.root).catch(() => (vault = null))
}
ipcMain.handle('appearance:get', () => appAppearance())
ipcMain.handle('hints:dismissed', async () => (await loadSettings()).dismissedHints ?? [])
ipcMain.handle('hints:dismiss', (_e, id: string) => dismissHint(id))
ipcMain.handle('hints:clear', () => saveSettings({ dismissedHints: [] }))
ipcMain.handle('appearance:set', (_e, changes: Partial<AppAppearance>) => saveAppAppearance(changes))
ipcMain.handle('appearance:set-vault', async (_e, changes: Partial<VaultAppearance>) => {
  const appearance = await requireVault().saveAppearance(changes)
  updateIcon(appearance.palette)
  return appearance
})
// The custom title bar: its colours for the window controls, and its menu buttons.
ipcMain.handle('window:chrome', (_e, color: string, symbolColor: string) => {
  win?.setTitleBarOverlay({ color, symbolColor, height: TITLE_BAR_HEIGHT })
})
ipcMain.handle('menu:popup', (_e, label: string, x: number, y: number) => {
  const item = Menu.getApplicationMenu()?.items.find((i) => i.label === label)
  if (win && item?.submenu) item.submenu.popup({ window: win, x: Math.round(x), y: Math.round(y) })
})
// A right-click menu: the id of the item clicked, or null when it closed without one.
ipcMain.handle('menu:context', (e, items: { id: string; label: string; enabled?: boolean; separator?: boolean }[]) => {
  const owner = BrowserWindow.fromWebContents(e.sender) ?? win
  if (!owner) return null
  return new Promise<string | null>((resolve) => {
    const menu = Menu.buildFromTemplate(
      items.map((i) => (i.separator ? { type: 'separator' as const } : { label: i.label, enabled: i.enabled !== false, click: () => resolve(i.id) })),
    )
    menu.popup({ window: owner, callback: () => resolve(null) })
  })
})
// Marbled sheets, rendered once in the renderer and cached here by
// engine|palette|tone|pattern|seed|size.
const marblePath = (key: string) => {
  if (!/^[a-z0-9|-]+$/i.test(key)) throw new Error('Bad marble key')
  return join(app.getPath('userData'), 'marbles', `${key.replace(/\|/g, '_')}.jpg`)
}
ipcMain.handle('marble:get', async (_e, key: string) => readFile(marblePath(key)).then((b) => new Uint8Array(b), () => null))
ipcMain.handle('marble:put', async (_e, key: string, bytes: Uint8Array) => {
  await mkdir(join(app.getPath('userData'), 'marbles'), { recursive: true })
  await writeFile(marblePath(key), bytes)
})
ipcMain.handle('vault:branch', () => (vault ? gitBranch(vault.root) : null))
ipcMain.handle('math:macros',async (_e, rel: string) => {
  const v = requireVault()
  return macrosFor(v, (await resolveRoot(v, rel).catch(() => null)) ?? rel)
})
ipcMain.handle('editor:context', async (_e, rel: string) => {
  const v = requireVault()
  return editorContextFor(v, (await resolveRoot(v, rel).catch(() => null)) ?? rel)
})
ipcMain.handle('bib:info', async (_e, rel: string) => {
  const v = requireVault()
  const root = (await resolveRoot(v, rel).catch(() => null)) ?? rel
  return bibInfo(v, root, cacheDirFor(v, root))
})
ipcMain.handle('paper:info', async (_e, rel: string, overrides?: Record<string, string>) => {
  const v = requireVault()
  const root = await resolveRoot(v, rel, overrides).catch(() => null)
  if (root) {
    const info = await paperInfo(v, root, overrides)
    if (root === rel || info.files.some((f) => f.rel === rel)) return info
  }
  // Not part of the document it would build: perhaps of one not marked yet.
  const found = await discoverPaperOf(v, rel)
  return found ? paperInfo(v, found) : null
})
ipcMain.handle('plugins:list', () => plugins.states())
ipcMain.handle(
  'plugins:change',
  (_e, id: string, c: { vaultEnabled?: boolean | null; defaultEnabled?: boolean; vaultSettings?: SettingValues; globalSettings?: SettingValues }) => plugins.change(id, c),
)
ipcMain.handle('plugins:open-link', (_e, id: string, url: string) => plugins.openLink(id, url))
ipcMain.handle('plugins:invoke', (_e, id: string, name: string, args: unknown[]) => plugins.invoke(id, name, args))
// The menu bar, generated from the renderer's command registry; sent again when its commands or their state change.
ipcMain.handle('menu:set', (_e, bar: MenuBarMenu[]) => {
  menuBar = bar
  buildMenu()
})
ipcMain.handle('paper:declare', (_e, root: string, on: boolean) => requireVault().savePaper(root, on))

/** The checked-out branch of the git repository containing `dir`, or null. */
async function gitBranch(dir: string): Promise<string | null> {
  for (let d = resolve(dir); ; d = resolve(d, '..')) {
    const head = await readFile(join(d, '.git', 'HEAD'), 'utf8').catch(() => null)
    if (head != null) return /^ref: refs\/heads\/(.+)$/m.exec(head)?.[1]?.trim() ?? head.trim().slice(0, 7)
    if (resolve(d, '..') === d) return null
  }
}

const TITLE_BAR_HEIGHT = 36

/** A menu item that asks the renderer to run the command `name` (an id in its command registry). */
const send = (name: string, arg?: unknown) => () => win?.webContents.send('menu', name, arg)

let menuBar: MenuBarMenu[] | null = null

function buildMenu(): void {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate(
      menuTemplate(menuBar, {
        send,
        templateFolder: {
          label: 'Template Folder',
          submenu: [
            { label: 'Show in Explorer', click: async () => shell.openPath(await globalTemplatesDir()) },
            { label: 'Change…', click: () => changeGlobalTemplates() },
          ],
        },
        spelling: {
          label: 'Check Spelling',
          type: 'checkbox',
          id: 'spellcheck',
          checked: spellChecked,
          click: (item) => {
            spellChecked = item.checked
            win?.webContents.send('menu', 'spellcheck', item.checked)
          },
        },
      }),
    ),
  )
}

async function createWindow(): Promise<void> {
  win = new BrowserWindow({
    width: 1500,
    height: 950,
    title: 'endleaf',
    icon: windowIcon(),
    // The renderer draws the title bar; Windows draws the window controls over it.
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#0F1424', symbolColor: '#EBE2D3', height: TITLE_BAR_HEIGHT },
    backgroundColor: '#1F2539',
    webPreferences: { preload: join(import.meta.dirname, '../preload/index.cjs'), sandbox: true, contextIsolation: true },
  })
  // The page never navigates: a link clicked anywhere (e.g. a \href inside
  // a math preview) must not replace the app or open new windows.
  win.webContents.on('will-navigate', (e, url) => {
    if (url !== win?.webContents.getURL()) e.preventDefault()
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  // The menus open from the title bar's buttons; their shortcuts still work.
  win.setMenuBarVisibility(false)
  // Closing asks the renderer first, which offers to save unsaved files and
  // then calls window:close. A crashed renderer can't answer, so it doesn't block.
  win.on('close', (e) => {
    if (closeConfirmed || !win || win.webContents.isCrashed()) return
    e.preventDefault()
    win.webContents.send('window:close-requested')
  })

  // A vault given on the command line (--vault=path) wins over the remembered one.
  const arg = process.argv.find((a) => a.startsWith('--vault='))?.slice('--vault='.length)
  const initial = arg ?? process.env.LATEX_VAULT ?? (await loadSettings()).lastVault
  if (initial) await openVault(initial).catch(() => null)

  if (process.env.ELECTRON_RENDERER_URL) await win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else await win.loadFile(join(import.meta.dirname, '../renderer/index.html'))
}

// vault://files/<vault-relative path> serves images and PDFs from the open
// vault to <img> tags and thumbnail rendering, and nothing outside it.
protocol.registerSchemesAsPrivileged([{ scheme: 'vault', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }])

async function serveVaultFile(request: Request): Promise<Response> {
  try {
    const rel = decodeURIComponent(new URL(request.url).pathname.slice(1))
    if (!isImage(rel)) return new Response('Only images are served', { status: 403 })
    const file = await net.fetch(pathToFileURL(requireVault().abs(rel)).toString())
    // The page's origin is file://, so fetch() (for PDF thumbnails) needs CORS.
    const headers = new Headers(file.headers)
    headers.set('Access-Control-Allow-Origin', '*')
    return new Response(file.body, { status: file.status, headers })
  } catch {
    return new Response('Not found', { status: 404 })
  }
}

// Groups the taskbar button and pins under the installed app's identity
// (electron-builder.yml's appId) rather than Electron's.
app.setAppUserModelId('com.endleaf.app')

// An installed copy runs once: starting it again brings the open window
// forward. Development builds skip this, so several can run side by side.
const primary = !app.isPackaged || app.requestSingleInstanceLock()
if (!primary) app.quit()
app.on('second-instance', () => {
  if (!win) return
  if (win.isMinimized()) win.restore()
  win.focus()
})

// Automatic updates (src/main/updates.ts): only an installed copy checks.
// Made on first use, so Help → Check for Updates… at launch already knows
// whether this copy is installed.
let updates: UpdateController | null = null
// Restart asks the renderer to run its close flow; this settles with its answer.
let pendingRestartAnswer: ((ok: boolean) => void) | null = null
function updateController(): UpdateController {
  return (updates ??= new UpdateController({
    updater: electronUpdater.autoUpdater,
    scheduler: { every: (ms, fn) => void setInterval(fn, ms) },
    packaged: app.isPackaged,
    onReady: (info) => win?.webContents.send('update:ready', info),
    // The same close flow as the window's close button: unsaved files first.
    confirmClose: () =>
      new Promise<boolean>((resolve) => {
        if (!win || win.webContents.isCrashed()) return resolve(true)
        pendingRestartAnswer?.(false)
        pendingRestartAnswer = resolve
        win.webContents.send('update:restart-requested')
      }),
    beforeInstall: closeForUpdate,
    installFailed: reopenAfterFailedUpdate,
    log: (...args) => console.warn(...args),
  }))
}
ipcMain.handle('update:restart', () => updateController().restart())
ipcMain.handle('update:check', () => updateController().checkNow())
ipcMain.handle('update:restart-answer', (_e, ok: boolean) => {
  pendingRestartAnswer?.(ok)
  pendingRestartAnswer = null
})

app.whenReady().then(async () => {
  if (!primary) return
  await migrateSettings()
  protocol.handle('vault', serveVaultFile)
  buildMenu()
  taskbarDark = await readTaskbarDark()
  // Fires on Windows when either theme setting changes.
  nativeTheme.on('updated', async () => {
    taskbarDark = await readTaskbarDark()
    updateIcon()
  })
  await createWindow()
  updateController().start()
})
app.on('window-all-closed', () => app.quit())
// Deletes nobody undid go to the OS trash on the way out.
app.on('before-quit', (e) => {
  if (released || !vault) return
  e.preventDefault()
  released = true
  closeVault().finally(() => app.quit())
})
app.on('will-quit', () => stopTouchpad())
