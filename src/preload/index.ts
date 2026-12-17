import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { Api, TouchpadEvent, TreeNode, UpdateReady, VaultInfo } from '../shared/api'
import type { PluginState } from '../shared/plugin'

// The renderer's only door to the filesystem and compiler. Everything goes
// through named IPC channels handled in src/main/index.ts.
const api: Api = {
  detectTeX: () => ipcRenderer.invoke('tex:detect'),
  openVault: () => ipcRenderer.invoke('vault:open'),
  getVault: () => ipcRenderer.invoke('vault:get'),
  recentVaults: () => ipcRenderer.invoke('vault:recent'),
  openVaultAt: (root) => ipcRenderer.invoke('vault:open-path', root),
  newVault: () => ipcRenderer.invoke('vault:new'),
  makeVault: (root, name, starter) => ipcRenderer.invoke('vault:make', root, name, starter),
  openGettingStarted: () => ipcRenderer.invoke('vault:getting-started'),
  startGettingStartedOver: () => ipcRenderer.invoke('vault:getting-started-over'),
  closeVault: () => ipcRenderer.invoke('vault:close'),
  forgetVault: (root) => ipcRenderer.invoke('vault:forget', root),
  setVaultName: (name) => ipcRenderer.invoke('vault:set-name', name),
  readFile: (rel) => ipcRenderer.invoke('file:read', rel),
  readOptional: (rel) => ipcRenderer.invoke('file:readOptional', rel),
  globalSnippets: () => ipcRenderer.invoke('snippets:global'),
  writeFile: (rel, text) => ipcRenderer.invoke('file:write', rel, text),
  renameFile: (from, to) => ipcRenderer.invoke('file:rename', from, to),
  trashFile: (rel) => ipcRenderer.invoke('file:trash', rel),
  createFile: (rel, text) => ipcRenderer.invoke('file:create', rel, text),
  createDir: (rel) => ipcRenderer.invoke('dir:create', rel),
  moveFiles: (moves) => ipcRenderer.invoke('file:move', moves),
  copyIn: (paths, dirRel) => ipcRenderer.invoke('file:copyIn', paths, dirRel),
  deleteFiles: (rels) => ipcRenderer.invoke('file:delete', rels),
  undeleteFiles: (token) => ipcRenderer.invoke('file:undelete', token),
  releaseFiles: (token) => ipcRenderer.invoke('file:release', token),
  revealFile: (rel) => ipcRenderer.invoke('shell:reveal', rel),
  openInDefaultApp: (rel) => ipcRenderer.invoke('shell:openFile', rel),
  listStarters: () => ipcRenderer.invoke('starters:list'),
  createFromStarter: (id, rel, values) => ipcRenderer.invoke('starters:create', id, rel, values),
  setVaultDefaultStarter: (name) => ipcRenderer.invoke('starters:setVaultDefault', name),
  openStartersFolder: (source) => ipcRenderer.invoke('starters:openFolder', source),
  dragPdf: (pdf) => ipcRenderer.send('pdf:drag', pdf),
  openPdf: (pdf) => ipcRenderer.invoke('pdf:open', pdf),
  compile: (rel) => ipcRenderer.invoke('compile', rel),
  compileDraft: (rel, buffers) => ipcRenderer.invoke('compile:draft', rel, buffers),
  compileSection: (rel, buffers, target, saving) => ipcRenderer.invoke('compile:section', rel, buffers, target, saving),
  readPdf: (abs) => ipcRenderer.invoke('pdf:read', abs),
  syncForward: (pdf, rel, line) => ipcRenderer.invoke('synctex:forward', pdf, rel, line),
  syncInverse: (pdf, page, x, y) => ipcRenderer.invoke('synctex:inverse', pdf, page, x, y),
  mathMacros: (rel) => ipcRenderer.invoke('math:macros', rel),
  editorContext: (rel) => ipcRenderer.invoke('editor:context', rel),
  bibInfo: (rel) => ipcRenderer.invoke('bib:info', rel),
  paperInfo: (rel, overrides) => ipcRenderer.invoke('paper:info', rel, overrides),
  declarePaper: (root, on) => ipcRenderer.invoke('paper:declare', root, on),
  listImages: () => ipcRenderer.invoke('images:list'),
  importImage: (sourcePath) => ipcRenderer.invoke('images:import', sourcePath),
  saveImage: (name, bytes) => ipcRenderer.invoke('images:save', name, bytes),
  moveToGlobalTemplates: (rel) => ipcRenderer.invoke('templates:move', rel),
  pathForFile: (file) => webUtils.getPathForFile(file),
  spellCheck: (words) => ipcRenderer.invoke('spell:check', words),
  spellSuggest: (word) => ipcRenderer.invoke('spell:suggest', word),
  addWord: (word) => ipcRenderer.invoke('spell:add', word),
  reloadWords: () => ipcRenderer.invoke('spell:reload'),
  setSpellcheckMenu: (on) => ipcRenderer.invoke('menu:set-spellcheck', on),
  openExternal: (url) => ipcRenderer.invoke('open-external', url),
  about: () => ipcRenderer.invoke('app:about'),
  touchpadStart: () => ipcRenderer.invoke('touchpad:start'),
  touchpadStop: () => ipcRenderer.invoke('touchpad:stop'),
  onTouchpad: (cb) => {
    const listener = (_e: unknown, ev: TouchpadEvent) => cb(ev)
    ipcRenderer.on('touchpad:event', listener)
    return () => ipcRenderer.removeListener('touchpad:event', listener)
  },
  onMenu: (cb) => {
    const listener = (_e: unknown, name: string, arg?: unknown) => cb(name, arg)
    ipcRenderer.on('menu', listener)
    return () => ipcRenderer.removeListener('menu', listener)
  },
  search: (query, opts, overrides) => ipcRenderer.invoke('search:run', query, opts, overrides),
  askAboutUnsaved:(files, action) => ipcRenderer.invoke('dialog:unsaved', files, action),
  keepUnsaved: (root, buffers) => ipcRenderer.invoke('unsaved:keep', root, buffers),
  recoverUnsaved: (root) => ipcRenderer.invoke('unsaved:recover', root),
  closeWindow: () => ipcRenderer.invoke('window:close'),
  onCloseRequested: (cb) => {
    const listener = () => cb()
    ipcRenderer.on('window:close-requested', listener)
    return () => ipcRenderer.removeListener('window:close-requested', listener)
  },
  checkForUpdates: () => ipcRenderer.invoke('update:check'),
  restartToUpdate: () => ipcRenderer.invoke('update:restart'),
  onUpdateReady: (cb) => {
    const listener = (_e: unknown, info: UpdateReady) => cb(info)
    ipcRenderer.on('update:ready', listener)
    return () => ipcRenderer.removeListener('update:ready', listener)
  },
  onRestartRequested: (cb) => {
    const listener = () => void cb().then((ok) => ipcRenderer.invoke('update:restart-answer', ok), () => ipcRenderer.invoke('update:restart-answer', false))
    ipcRenderer.on('update:restart-requested', listener)
    return () => ipcRenderer.removeListener('update:restart-requested', listener)
  },
  onTreeChanged: (cb) => {
    const listener = (_e: unknown, tree: TreeNode[]) => cb(tree)
    ipcRenderer.on('tree-changed', listener)
    return () => ipcRenderer.removeListener('tree-changed', listener)
  },
  getAppearance: () => ipcRenderer.invoke('appearance:get'),
  dismissedHints: () => ipcRenderer.invoke('hints:dismissed'),
  dismissHint: (id) => ipcRenderer.invoke('hints:dismiss', id),
  clearDismissedHints: () => ipcRenderer.invoke('hints:clear'),
  setAppearance: (changes) => ipcRenderer.invoke('appearance:set', changes),
  setVaultAppearance: (changes) => ipcRenderer.invoke('appearance:set-vault', changes),
  setWindowChrome: (color, symbolColor) => ipcRenderer.invoke('window:chrome', color, symbolColor),
  popupMenu: (label, x, y) => ipcRenderer.invoke('menu:popup', label, x, y),
  setMenuBar: (bar) => ipcRenderer.invoke('menu:set', bar),
  contextMenu: (items) => ipcRenderer.invoke('menu:context', items),
  gitBranch: () => ipcRenderer.invoke('vault:branch'),
  marbleGet: (key) => ipcRenderer.invoke('marble:get', key),
  marblePut: (key, bytes) => ipcRenderer.invoke('marble:put', key, bytes),
  onVaultChanged: (cb) => {
    const listener = (_e: unknown, vault: VaultInfo) => cb(vault)
    ipcRenderer.on('vault-changed', listener)
    return () => ipcRenderer.removeListener('vault-changed', listener)
  },
  plugins: () => ipcRenderer.invoke('plugins:list'),
  changePlugin: (id, change) => ipcRenderer.invoke('plugins:change', id, change),
  pluginInvoke: (id, name, args) => ipcRenderer.invoke('plugins:invoke', id, name, args),
  pluginOpenLink: (id, url) => ipcRenderer.invoke('plugins:open-link', id, url),
  onPluginsChanged: (cb) => {
    const listener = (_e: unknown, states: PluginState[]) => cb(states)
    ipcRenderer.on('plugins:changed', listener)
    return () => ipcRenderer.removeListener('plugins:changed', listener)
  },
  onPluginEvent: (cb) => {
    const listener = (_e: unknown, id: string, event: string, data: unknown) => cb(id, event, data)
    ipcRenderer.on('plugins:event', listener)
    return () => ipcRenderer.removeListener('plugins:event', listener)
  },
}

contextBridge.exposeInMainWorld('api', api)
