const { app, BrowserWindow, WebContentsView, ipcMain, shell, session, Menu, clipboard } = require('electron')
const path = require('node:path')

const views = new Map()
let mainWindow
let activeTabId = null
let downloadSequence = 0
const activeDownloads = new Map()
const isDev = !app.isPackaged

function sendToRenderer(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload)
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 620,
    backgroundColor: '#0b1020',
    title: 'Nova Browser',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  if (isDev) mainWindow.loadURL('http://127.0.0.1:5173')
  else mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'))
  mainWindow.on('resize', () => sendToRenderer('nova:window-resized'))
  mainWindow.on('closed', () => { mainWindow = null })
}

function getView(tabId) { return views.get(String(tabId)) }

function ensureView(tabId) {
  const id = String(tabId)
  let view = views.get(id)
  if (view) return view
  view = new WebContentsView({
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true }
  })
  view.webContents.setWindowOpenHandler(({ url }) => {
    sendToRenderer('nova:new-tab-request', { url })
    return { action: 'deny' }
  })
  view.webContents.on('context-menu', (_event, params) => {
    const template = []
    if (params.mediaType === 'image' && params.srcURL) {
      template.push(
        { label: 'Save image as…', click: () => view.webContents.downloadURL(params.srcURL) },
        { label: 'Copy image address', click: () => clipboard.writeText(params.srcURL) }
      )
    }
    if (params.linkURL) {
      if (template.length) template.push({ type: 'separator' })
      template.push({ label: 'Open link in new tab', click: () => sendToRenderer('nova:new-tab-request', { url: params.linkURL }) })
      template.push({ label: 'Copy link address', click: () => clipboard.writeText(params.linkURL) })
    }
    if (params.selectionText) {
      if (template.length) template.push({ type: 'separator' })
      template.push({ label: 'Copy', role: 'copy' })
    }
    if (template.length) Menu.buildFromTemplate(template).popup({ window: mainWindow })
  })
  view.webContents.on('page-title-updated', (_event, title) => sendToRenderer('nova:page-title', { tabId: id, title }))
  view.webContents.on('page-favicon-updated', (_event, favicons) => {
    const favicon = Array.isArray(favicons) ? favicons[0] : undefined
    if (favicon) sendToRenderer('nova:page-favicon', { tabId: id, favicon })
  })
  // Some sites do not emit page-favicon-updated reliably; read the icon after each page load.
  view.webContents.on('did-finish-load', async () => {
    try {
      const favicon = await view.webContents.executeJavaScript(`(() => {
        const icon = document.querySelector('link[rel~="icon"], link[rel="shortcut icon"]');
        return icon?.href || new URL('/favicon.ico', location.origin).href;
      })()`)
      if (favicon) sendToRenderer('nova:page-favicon', { tabId: id, favicon })
    } catch {}
  })
  view.webContents.on('did-navigate', (_event, url) => sendToRenderer('nova:page-url', { tabId: id, url }))
  view.webContents.on('did-navigate-in-page', (_event, url) => sendToRenderer('nova:page-url', { tabId: id, url }))
  view.webContents.on('did-fail-load', (_event, code, description, validatedURL, isMainFrame) => {
    if (isMainFrame && code !== -3) sendToRenderer('nova:page-error', { tabId: id, description, url: validatedURL })
  })
  views.set(id, view)
  return view
}

function activateView(tabId) {
  const id = tabId === null ? null : String(tabId)
  if (!mainWindow) return
  for (const [key, view] of views) {
    if (key === id) {
      if (!view.webContents.isDestroyed() && !mainWindow.contentView.children.includes(view)) mainWindow.contentView.addChildView(view)
    } else if (mainWindow.contentView.children.includes(view)) {
      mainWindow.contentView.removeChildView(view)
    }
  }
  activeTabId = id
}

ipcMain.handle('nova:navigate', async (_event, { tabId, url }) => {
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) throw new Error('Only HTTP and HTTPS websites are supported.')
  const view = ensureView(tabId)
  activateView(tabId)
  await view.webContents.loadURL(url)
  return true
})
ipcMain.handle('nova:activate-tab', (_event, tabId) => { activateView(tabId) })
ipcMain.handle('nova:close-tab', (_event, tabId) => {
  const id = String(tabId)
  const view = views.get(id)
  if (!view) return
  if (mainWindow && mainWindow.contentView.children.includes(view)) mainWindow.contentView.removeChildView(view)
  view.webContents.close()
  views.delete(id)
  if (activeTabId === id) activeTabId = null
})
ipcMain.handle('nova:set-bounds', (_event, bounds) => {
  if (!mainWindow || !activeTabId) return
  const view = getView(activeTabId)
  if (!view || !mainWindow.contentView.children.includes(view)) return
  view.setBounds({
    x: Math.round(bounds.x),
    y: Math.round(bounds.y),
    width: Math.max(0, Math.round(bounds.width)),
    height: Math.max(0, Math.round(bounds.height))
  })
})
ipcMain.handle('nova:back', (_event, tabId) => { const view = getView(tabId); if (view && view.webContents.canGoBack()) view.webContents.goBack() })
ipcMain.handle('nova:forward', (_event, tabId) => { const view = getView(tabId); if (view && view.webContents.canGoForward()) view.webContents.goForward() })
ipcMain.handle('nova:reload', (_event, tabId) => { const view = getView(tabId); if (view) view.webContents.reload() })
ipcMain.handle('nova:pause-download', (_event, id) => { const item = activeDownloads.get(String(id)); if (item && !item.isPaused()) item.pause() })
ipcMain.handle('nova:resume-download', (_event, id) => { const item = activeDownloads.get(String(id)); if (item && item.canResume()) item.resume() })
ipcMain.handle('nova:open-download', async (_event, filePath) => {
  if (typeof filePath !== 'string' || !path.isAbsolute(filePath)) return
  return shell.openPath(filePath)
})
ipcMain.handle('nova:show-download', (_event, filePath) => {
  if (typeof filePath !== 'string' || !path.isAbsolute(filePath)) return
  shell.showItemInFolder(filePath)
})
ipcMain.handle('nova:open-downloads-folder', () => shell.openPath(app.getPath('downloads')))
ipcMain.handle('nova:open-external', (_event, url) => {
  if (typeof url === 'string' && /^https?:\/\//i.test(url)) return shell.openExternal(url)
})

app.whenReady().then(() => {
  session.defaultSession.on('will-download', (_event, item) => {
    const id = String(++downloadSequence) + '-' + Date.now()
    activeDownloads.set(id, item)
    const publish = (state) => sendToRenderer('nova:download-update', {
      id,
      filename: item.getFilename(),
      url: item.getURL(),
      path: item.getSavePath(),
      received: item.getReceivedBytes(),
      total: item.getTotalBytes(),
      canResume: item.canResume(),
      state
    })
    publish('progressing')
    item.on('updated', (_event, state) => publish(item.isPaused() ? 'paused' : state === 'interrupted' ? 'interrupted' : 'progressing'))
    item.once('done', (_event, state) => { publish(state); activeDownloads.delete(id) })
  })
  createWindow()
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow() })
})
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
app.on('before-quit', () => {
  for (const view of views.values()) if (!view.webContents.isDestroyed()) view.webContents.close()
  views.clear()
})
