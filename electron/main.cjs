const { app, BrowserWindow, WebContentsView, ipcMain, shell, session, Menu, clipboard, dialog, nativeImage, safeStorage } = require('electron')
const path = require('node:path')
const fs = require('node:fs')

const views = new Map()
const bsuDisplayUrls = new Map()
const bsuFilePaths = new Map()
const attachedViewIds = new Set()
const incognitoTabIds = new Set()
const pageFavicons = new Map()
let mainWindow
let downloadsPopupWindow = null
let activeTabId = null
let memorySaverEnabled = false
let memorySaverTimer = null
const lastTabActiveAt = new Map()
const pinnedMemoryTabs = new Set()
const suspendedMemoryTabs = new Set()
let downloadSequence = 0
const activeDownloads = new Map()
let protectionEnabled = true
let protectionBlockedCount = 0
const blockedAdAndTrackerHosts = [
  'doubleclick.net', 'googlesyndication.com', 'googleadservices.com',
  'adservice.google.com', 'adnxs.com', 'adsrvr.org', 'adform.net',
  'taboola.com', 'outbrain.com', 'criteo.com', 'pubmatic.com',
  'openx.net', 'rubiconproject.com', 'smartadserver.com', 'scorecardresearch.com',
  'google-analytics.com', 'analytics.google.com', 'connect.facebook.net',
  'pixel.facebook.com', 'analytics.tiktok.com', 'hotjar.com',
  'segment.io', 'api.segment.io', 'clarity.ms'
]
function isBlockedAdOrTracker(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/^www\./, '')
  return blockedAdAndTrackerHosts.some(domain => host === domain || host.endsWith('.' + domain))
}
// Popup contents are session-only; the full download history is stored separately.
let sessionPopupDownloads = []
const downloadStatePath = path.join(app.getPath('userData'), 'nova-downloads.json')
const dismissedDownloadsPath = path.join(app.getPath('userData'), 'nova-dismissed-downloads.json')
let dismissedDownloads = new Set()
try { dismissedDownloads = new Set(JSON.parse(fs.readFileSync(dismissedDownloadsPath, 'utf8')) || []) } catch {}
function persistDismissedDownloads() { try { fs.writeFileSync(dismissedDownloadsPath, JSON.stringify([...dismissedDownloads])) } catch (error) { console.error('Could not save removed download history:', error) } }
let savedDownloads = {}
try { savedDownloads = JSON.parse(fs.readFileSync(downloadStatePath, 'utf8')) || {} } catch {}
const isDev = !app.isPackaged

function persistDownloads() {
  try { fs.mkdirSync(path.dirname(downloadStatePath), { recursive: true }); fs.writeFileSync(downloadStatePath, JSON.stringify(savedDownloads, null, 2)) } catch (error) { console.error('Could not save download state:', error) }
}

function downloadMetadata(item, id) {
  if (dismissedDownloads.has(String(id))) return
  const filePath = item.getSavePath()
  if (!filePath || !path.isAbsolute(filePath) || !item.getURL()) return
  savedDownloads[id] = { id, filename: item.getFilename(), path: filePath, urlChain: item.getURLChain(), mimeType: item.getMimeType(), offset: item.getReceivedBytes(), length: item.getTotalBytes(), lastModified: item.getLastModifiedTime(), eTag: item.getETag(), startTime: item.getStartTime() }
  persistDownloads()
}

ipcMain.handle('nova:remove-download-history', (_event, id) => {
  const key = String(id)
  dismissedDownloads.add(key)
  delete savedDownloads[key]
  persistDownloads()
  persistDismissedDownloads()
  return true
})
ipcMain.handle('nova:clear-download-history', (_event, ids) => {
  for (const id of Array.isArray(ids) ? ids : []) {
    const key = String(id)
    dismissedDownloads.add(key)
    delete savedDownloads[key]
  }
  persistDownloads()
  persistDismissedDownloads()
  return true
})

const passwordVaultPath = path.join(app.getPath('userData'), 'nova-passwords.enc')
function readPasswordVault() {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Secure password storage is unavailable. Set up your Linux keyring and restart Nova Browser.')
  try {
    const encrypted = fs.readFileSync(passwordVaultPath)
    return JSON.parse(safeStorage.decryptString(encrypted))
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
}
function writePasswordVault(items) {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Secure password storage is unavailable. Set up your Linux keyring and restart Nova Browser.')
  fs.mkdirSync(path.dirname(passwordVaultPath), { recursive: true })
  const encrypted = safeStorage.encryptString(JSON.stringify(items))
  fs.writeFileSync(passwordVaultPath, encrypted, { mode: 0o600 })
}
ipcMain.handle('nova:get-passwords', () => {
  try { return { ok:true, passwords:readPasswordVault() } }
  catch (error) { return { ok:false, message:error.message || 'Could not read saved passwords.' } }
})
ipcMain.handle('nova:save-password', (_event, item = {}) => {
  try {
    if (typeof item.website !== 'string' || typeof item.username !== 'string' || typeof item.password !== 'string' || !item.website.trim() || !item.username.trim() || !item.password) return { ok:false, message:'Enter a website, username and password.' }
    let parsed
    try { parsed = new URL(item.website.trim()) } catch { return { ok:false, message:'Enter a valid website address.' } }
    if (!['http:','https:'].includes(parsed.protocol)) return { ok:false, message:'Only HTTP and HTTPS websites can be saved.' }
    const passwords = readPasswordVault()
    const existing = passwords.findIndex(entry => entry.website === parsed.origin && entry.username === item.username.trim())
    const password = { id:existing >= 0 ? passwords[existing].id : require('node:crypto').randomUUID(), website:parsed.origin, username:item.username.trim(), password:item.password }
    if (existing >= 0) passwords[existing] = password
    else passwords.unshift(password)
    writePasswordVault(passwords)
    return { ok:true, password }
  } catch (error) { return { ok:false, message:error.message || 'Could not save password.' } }
})
ipcMain.handle('nova:delete-password', (_event, id) => {
  try {
    if (typeof id !== 'string') return { ok:false, message:'Invalid saved password.' }
    const passwords = readPasswordVault().filter(item => item.id !== id)
    writePasswordVault(passwords)
    return { ok:true }
  } catch (error) { return { ok:false, message:error.message || 'Could not delete password.' } }
})
ipcMain.handle('nova:copy-text', (_event, value) => {
  if (typeof value !== 'string') return { ok:false, message:'Invalid text.' }
  clipboard.writeText(value)
  return { ok:true }
})

ipcMain.handle('nova:get-cookies', async () => {
  try {
    const cookies = await session.defaultSession.cookies.get({})
    return { ok: true, cookies: cookies.map(cookie => ({ ...cookie, url: `${cookie.secure ? 'https' : 'http'}://${String(cookie.domain || '').replace(/^\\./, '')}${cookie.path || '/'}` })) }
  } catch (error) { return { ok: false, message: error.message || 'Could not load cookies.' } }
})
ipcMain.handle('nova:remove-cookie', async (_event, item = {}) => {
  try {
    if (typeof item.url !== 'string' || typeof item.name !== 'string') return { ok: false, message: 'Invalid cookie.' }
    await session.defaultSession.cookies.remove(item.url, item.name)
    return { ok: true }
  } catch (error) { return { ok: false, message: error.message || 'Could not delete cookie.' } }
})
ipcMain.handle('nova:remove-all-cookies', async () => {
  try { await session.defaultSession.clearStorageData({ storages: ['cookies'] }); return { ok: true } }
  catch (error) { return { ok: false, message: error.message || 'Could not delete cookies.' } }
})

ipcMain.handle('nova:clear-browsing-data', async (_event, options = {}) => {
  const selected = options && typeof options === 'object' ? options : {}
  try {
    if (selected.cookies) await session.defaultSession.clearStorageData({ storages: ['cookies'] })
    if (selected.cache) await session.defaultSession.clearCache()
    if (selected.cookies) await session.defaultSession.clearStorageData({ storages: ['localstorage', 'indexdb', 'serviceworkers', 'cachestorage', 'websql'] })
    return { ok: true }
  } catch (error) {
    return { ok: false, message: error.message || 'Could not clear browsing data.' }
  }
})

ipcMain.handle('nova:picture-in-picture', async (_event, tabId) => {
  const view = getView(tabId)
  if (!view || view.webContents.isDestroyed()) return { ok:false, message:'Open a webpage first.' }
  try {
    const result = await view.webContents.executeJavaScript(`(async()=>{const videos=[...document.querySelectorAll('video')].filter(v=>v.readyState>=1&&!v.paused);const video=videos.sort((a,b)=>(b.videoWidth*b.videoHeight)-(a.videoWidth*a.videoHeight))[0]||[...document.querySelectorAll('video')].find(v=>v.readyState>=1);if(!video)return {ok:false,message:'No video was found on this page.'};try{if(video.disablePictureInPicture)video.disablePictureInPicture=false;await video.requestPictureInPicture();return {ok:true}}catch(e){return {ok:false,message:e.message||'Picture-in-Picture is not supported by this video.'}}})()`)
    return result
  } catch (error) { return { ok:false, message:error.message || 'Could not start Picture-in-Picture.' } }
})

const installedSiteApps = new Map()
async function createSiteAppWindow(url, title) {
  let parsed
  try { parsed = new URL(url) } catch { return { ok:false, message:'Invalid website address.' } }
  if (!['http:', 'https:'].includes(parsed.protocol)) return { ok:false, message:'Only HTTP and HTTPS websites can be opened as apps.' }
  const existing = installedSiteApps.get(parsed.origin)
  if (existing && !existing.isDestroyed()) { existing.focus(); return { ok:true, alreadyOpen:true } }
  const appWindow = new BrowserWindow({ width:1200, height:800, minWidth:700, minHeight:500, title:String(title || parsed.hostname).slice(0,100), backgroundColor:'#ffffff', autoHideMenuBar:true, webPreferences:{ contextIsolation:true, nodeIntegration:false, sandbox:true } })
  installedSiteApps.set(parsed.origin, appWindow)
  appWindow.on('closed',()=>installedSiteApps.delete(parsed.origin))
  try { await appWindow.loadURL(url); return { ok:true } }
  catch (error) { installedSiteApps.delete(parsed.origin); if(!appWindow.isDestroyed())appWindow.close(); return { ok:false, message:error.message || 'Could not open app window.' } }
}
async function createFaviconIco(faviconUrl, siteUrl, safeName) {
  const candidates = []
  if (typeof faviconUrl === 'string' && /^https?:\/\//i.test(faviconUrl)) candidates.push(faviconUrl)
  try { candidates.push(new URL('/favicon.ico', siteUrl).href) } catch {}
  for (const candidate of [...new Set(candidates)]) {
    try {
      const response = await fetch(candidate)
      if (!response.ok) continue
      const bytes = Buffer.from(await response.arrayBuffer())
      const image = nativeImage.createFromBuffer(bytes)
      if (image.isEmpty()) continue
      const png = image.resize({ width:64, height:64, quality:'best' }).toPNG()
      const size = image.resize({ width:64, height:64, quality:'best' }).getSize()
      const header = Buffer.alloc(22)
      header.writeUInt16LE(0,0); header.writeUInt16LE(1,2); header.writeUInt16LE(1,4)
      header.writeUInt8(size.width >= 256 ? 0 : size.width,6); header.writeUInt8(size.height >= 256 ? 0 : size.height,7)
      header.writeUInt8(0,8); header.writeUInt8(0,9); header.writeUInt16LE(1,10); header.writeUInt16LE(32,12)
      header.writeUInt32LE(png.length,14); header.writeUInt32LE(22,18)
      const dir = path.join(app.getPath('userData'),'site-app-icons')
      fs.mkdirSync(dir,{recursive:true})
      const iconPath = path.join(dir, safeName + '.ico')
      fs.writeFileSync(iconPath,Buffer.concat([header,png]))
      return iconPath
    } catch {}
  }
  return ''
}
ipcMain.handle('nova:install-site-app', async (_event, { url, title, favicon }) => {
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) return { ok:false, message:'Only HTTP and HTTPS websites can be installed.' }
  let parsed
  try { parsed = new URL(url) } catch { return { ok:false, message:'Invalid website address.' } }
  if (process.platform !== 'win32') return { ok:false, message:'Desktop app shortcuts are currently supported on Windows.' }
  const defaultName = String(title || parsed.hostname).replace(/[\\/:*?"<>|]/g,' ').trim().slice(0,80) || parsed.hostname
  const choice = await dialog.showSaveDialog(mainWindow, {
    title:'Install website on Desktop',
    buttonLabel:'Create desktop app',
    defaultPath:path.join(app.getPath('desktop'), defaultName + '.lnk'),
    filters:[{name:'Desktop shortcut',extensions:['lnk']}]
  })
  if (choice.canceled || !choice.filePath) return { ok:false, cancelled:true }
  const shortcutPath = choice.filePath.toLowerCase().endsWith('.lnk') ? choice.filePath : choice.filePath + '.lnk'
  const shortcutName = path.basename(shortcutPath, '.lnk')
  const iconPath = await createFaviconIco(favicon, url, shortcutName.replace(/[^a-z0-9_-]/gi,'_').slice(0,60) || 'site')
  const args = app.isPackaged ? [`--nova-site-app=${url}`] : [app.getAppPath(), `--nova-site-app=${url}`]
  const created = shell.writeShortcutLink(shortcutPath, 'create', {
    target:process.execPath,
    args,
    cwd:app.getAppPath(),
    description:`Open ${title || parsed.hostname} in Nova Browser`,
    ...(iconPath ? {icon:iconPath,iconIndex:0} : {})
  })
  if (!created) return { ok:false, message:'Windows could not create the desktop shortcut.' }
  const opened = await createSiteAppWindow(url, shortcutName)
  return { ok:true, shortcutPath, iconCreated:Boolean(iconPath), opened:opened.ok }
})

ipcMain.handle('nova:open-find-bar', async (_event, tabId) => {
 const view=getView(tabId);if(!view||view.webContents.isDestroyed())return false
 const script=`(()=>{let bar=document.getElementById('__nova_find_bar');if(bar){bar.remove();return true}bar=document.createElement('div');bar.id='__nova_find_bar';bar.style.cssText='position:fixed;top:12px;right:16px;z-index:2147483647;display:flex;align-items:center;gap:6px;padding:8px;background:#171e2c;color:#edf0fa;border:1px solid #64708a;border-radius:10px;box-shadow:0 8px 30px #0008;font:13px Arial,sans-serif';const input=document.createElement('input');input.placeholder='Find in page';input.style.cssText='width:220px;padding:7px;border:1px solid #46516b;border-radius:6px;background:#0e1420;color:#fff;outline:none';const button=(label,fn)=>{const b=document.createElement('button');b.textContent=label;b.style.cssText='padding:6px 9px;border:1px solid #46516b;border-radius:6px;background:#293348;color:#fff;cursor:pointer';b.onclick=fn;return b};const run=back=>{if(input.value)window.find(input.value,false,!!back,true,false,false,false)};input.addEventListener('input',()=>{if(input.value)window.find(input.value,false,false,true,false,false,false)});input.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();run(e.shiftKey)}if(e.key==='Escape')bar.remove()});bar.append(input,button('↑',()=>run(true)),button('↓',()=>run(false)),button('×',()=>bar.remove()));document.documentElement.append(bar);input.focus();input.select();return true})()`;
 try{return await view.webContents.executeJavaScript(script)}catch{return false}
})
ipcMain.handle('nova:get-zoom',(_event,tabId)=>{const view=getView(tabId);return view&&!view.webContents.isDestroyed()?view.webContents.getZoomFactor():1})
ipcMain.handle('nova:set-zoom',(_event,{tabId,factor})=>{const view=getView(tabId);if(!view||view.webContents.isDestroyed())return false;view.webContents.setZoomFactor(Math.max(.25,Math.min(3,Number(factor)||1)));return true})
ipcMain.handle('nova:print-page',async(_event,tabId)=>{const view=getView(tabId);if(!view||view.webContents.isDestroyed())return {ok:false,message:'Open a webpage first.'};return new Promise(resolve=>view.webContents.print({silent:false,printBackground:true},(success,reason)=>resolve(success?{ok:true}:{ok:false,message:reason||'Print was cancelled.'})))})
ipcMain.handle('nova:save-page-pdf',async(_event,tabId)=>{const view=getView(tabId);if(!view||view.webContents.isDestroyed())return {ok:false,message:'Open a webpage first.'};const choice=await dialog.showSaveDialog(mainWindow,{title:'Save webpage as PDF',defaultPath:path.join(app.getPath('documents'),'webpage.pdf'),filters:[{name:'PDF document',extensions:['pdf']}]});if(choice.canceled||!choice.filePath)return {ok:false,cancelled:true};try{const data=await view.webContents.printToPDF({printBackground:true,preferCSSPageSize:true});fs.writeFileSync(choice.filePath,data);return {ok:true,path:choice.filePath}}catch(error){return {ok:false,message:error.message||'Could not create PDF.'}}})
ipcMain.handle('nova:toggle-fullscreen',()=>{if(!mainWindow||mainWindow.isDestroyed())return false;mainWindow.setFullScreen(!mainWindow.isFullScreen());return mainWindow.isFullScreen()})
ipcMain.handle('nova:capture-screenshot',async(_event,tabId)=>{const view=getView(tabId);if(!view||view.webContents.isDestroyed())return {ok:false,message:'Open a webpage first.'};const choice=await dialog.showSaveDialog(mainWindow,{title:'Save webpage screenshot',defaultPath:path.join(app.getPath('pictures'),'Nova-screenshot.png'),filters:[{name:'PNG image',extensions:['png']}]});if(choice.canceled||!choice.filePath)return {ok:false,cancelled:true};try{const image=await view.webContents.capturePage();fs.writeFileSync(choice.filePath,image.toPNG());return {ok:true,path:choice.filePath}}catch(error){return {ok:false,message:error.message||'Could not capture screenshot.'}}})
ipcMain.handle('nova:save-page-offline',async(_event,tabId)=>{const view=getView(tabId);if(!view||view.webContents.isDestroyed())return {ok:false,message:'Open a webpage first.'};const choice=await dialog.showSaveDialog(mainWindow,{title:'Save webpage for offline viewing',defaultPath:path.join(app.getPath('documents'),'webpage.html'),filters:[{name:'Webpage with resources',extensions:['html']}]});if(choice.canceled||!choice.filePath)return {ok:false,cancelled:true};try{await view.webContents.savePage(choice.filePath,'HTMLComplete');return {ok:true,path:choice.filePath}}catch(error){return {ok:false,message:error.message||'Could not save webpage.'}}})

ipcMain.handle('nova:set-reader-mode', async (_event, { tabId, enabled }) => {
  const view = getView(tabId)
  if (!view || view.webContents.isDestroyed()) return { ok: false, message: 'Open a webpage first.' }
  const script = enabled ? `(() => {
    if (window.__novaReaderActive) return true;
    const source = document.querySelector('article, main, [role="main"]') || document.body;
    const clone = source.cloneNode(true);
    clone.querySelectorAll('script, style, nav, header, footer, aside, form, button, iframe, [aria-hidden="true"], [role="navigation"], [role="complementary"]').forEach(el => el.remove());
    const content = clone.innerHTML.trim();
    const text = (clone.innerText || '').trim();
    if (text.length < 180) return false;
    window.__novaReaderOriginal = document.body.innerHTML;
    window.__novaReaderTitle = document.title;
    document.body.innerHTML = '';
    const style = document.createElement('style');
    style.id = 'nova-reader-style';
    style.textContent = 'html,body{margin:0!important;min-height:100%!important;background:#f6f1e7!important;color:#28251f!important;font-family:Georgia,serif!important}#nova-reader{max-width:780px;margin:0 auto;padding:28px 34px 80px;font:19px/1.85 Georgia,serif;color:inherit}#nova-reader-bar{position:sticky;top:0;z-index:2147483647;display:flex;justify-content:center;gap:8px;padding:12px;background:#e9e0d1;border-bottom:1px solid #d4c9b8;font:13px Arial,sans-serif}#nova-reader-bar button{border:1px solid #b8ad9d;border-radius:7px;padding:7px 11px;background:#fff;color:#28251f;cursor:pointer}#nova-reader h1{font:700 2.1em/1.2 Georgia,serif;margin:25px 0}#nova-reader img{max-width:100%;height:auto;border-radius:8px}#nova-reader p{margin:0 0 1.2em}#nova-reader a{color:#6654ad}#nova-reader.dark{background:#171a21;color:#e5e2dc}#nova-reader.sepia{background:#f1e2c6;color:#493b2b}body:has(#nova-reader.dark){background:#171a21!important}body:has(#nova-reader.sepia){background:#f1e2c6!important}body:has(#nova-reader.dark) #nova-reader-bar,body:has(#nova-reader.sepia) #nova-reader-bar{background:#242936;border-color:#41495b}body:has(#nova-reader.dark) #nova-reader-bar button,body:has(#nova-reader.sepia) #nova-reader-bar button{background:#343b4c;color:#eee;border-color:#515b70}@media(max-width:600px){#nova-reader{padding:20px 18px;font-size:17px}}';
    document.head.appendChild(style);
    const bar = document.createElement('div'); bar.id='nova-reader-bar';
    const theme = document.createElement('button'); theme.textContent='Theme'; theme.onclick=()=>{const r=document.getElementById('nova-reader');r.classList.toggle('dark');if(!r.classList.contains('dark'))r.classList.toggle('sepia')};
    const smaller = document.createElement('button'); smaller.textContent='A−'; smaller.onclick=()=>{const r=document.getElementById('nova-reader');r.style.fontSize=Math.max(14,(parseFloat(getComputedStyle(r).fontSize)-1))+'px'};
    const larger = document.createElement('button'); larger.textContent='A+'; larger.onclick=()=>{const r=document.getElementById('nova-reader');r.style.fontSize=Math.min(30,(parseFloat(getComputedStyle(r).fontSize)+1))+'px'};
    const close = document.createElement('button'); close.textContent='Exit Reader Mode'; close.onclick=()=>{document.body.innerHTML=window.__novaReaderOriginal||'';const s=document.getElementById('nova-reader-style');if(s)s.remove();window.__novaReaderActive=false};
    bar.append(theme,smaller,larger,close);
    const reader=document.createElement('article');reader.id='nova-reader';reader.innerHTML='<h1>'+String(window.__novaReaderTitle||document.title).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]))+'</h1>'+content;
    document.body.append(bar,reader);window.__novaReaderActive=true;return true;
  })()` : `(() => { if (!window.__novaReaderActive) return true; document.body.innerHTML=window.__novaReaderOriginal||''; const s=document.getElementById('nova-reader-style');if(s)s.remove();window.__novaReaderActive=false;return true })()`
  try { const ok = await view.webContents.executeJavaScript(script); return { ok: !!ok, message: ok ? '' : 'This page does not contain enough article text.' } }
  catch (error) { return { ok: false, message: 'Could not activate Reader Mode on this page.' } }
})
ipcMain.handle('nova:set-protection-enabled', (_event, enabled) => { protectionEnabled = enabled !== false; return { enabled: protectionEnabled, blockedCount: protectionBlockedCount } })
ipcMain.handle('nova:get-protection-stats', () => ({ enabled: protectionEnabled, blockedCount: protectionBlockedCount }))

function sendToRenderer(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload)
}
ipcMain.on('nova:page-pointer-down', (event) => {
  if ([...views.values()].some(view => view.webContents === event.sender)) sendToRenderer('nova:page-pointer-down')
})

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 620,
    backgroundColor: '#0b1020',
    show: false,
    title: `Nova Browser v${app.getVersion()}`,
    icon: nativeImage.createFromPath(path.join(__dirname, 'nova-icon.svg')),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  // Keep the browser interface at 100%; route zoom shortcuts to the active webpage.
  mainWindow.webContents.setZoomFactor(1)
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && (input.control || input.meta) && String(input.key || '').toLowerCase() === 'r') {
      event.preventDefault()
      const view = getView(activeTabId)
      if (view && !view.webContents.isDestroyed()) view.webContents.reload()
      return
    }
    if (input.type === 'keyDown' && (String(input.key || '').toLowerCase() === 'f12' || ((input.control || input.meta) && input.shift && String(input.key || '').toLowerCase() === 'i'))) {
      const view = getView(activeTabId)
      if (view && !view.webContents.isDestroyed()) {
        event.preventDefault()
        if (view.webContents.isDevToolsOpened()) view.webContents.closeDevTools()
        else view.webContents.openDevTools({ mode:'detach' })
        return
      }
    }
    if (handleZoomShortcut(event, input, activeTabId)) return
  })
  if (isDev) mainWindow.loadURL('http://127.0.0.1:5173')
  else mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'))
  mainWindow.once('ready-to-show', () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.show()
  })
  let uiCrashRecoveryAttempted = false
  mainWindow.webContents.on('render-process-gone', (_event, details = {}) => {
    console.error('Nova browser interface renderer exited:', details.reason, details.exitCode)
    if (uiCrashRecoveryAttempted || !mainWindow || mainWindow.isDestroyed()) return
    uiCrashRecoveryAttempted = true
    setTimeout(() => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.reload()
    }, 700)
  })
  mainWindow.webContents.on('did-finish-load', () => { uiCrashRecoveryAttempted = false })
  mainWindow.on('unresponsive', () => console.warn('Nova Browser interface is temporarily unresponsive.'))
  mainWindow.on('responsive', () => console.info('Nova Browser interface has recovered.'))
  mainWindow.on('resize', () => sendToRenderer('nova:window-resized'))
  mainWindow.on('minimize', () => {
    if (downloadsPopupWindow && !downloadsPopupWindow.isDestroyed()) downloadsPopupWindow.close()
  })
  mainWindow.on('closed', () => {
    if (downloadsPopupWindow && !downloadsPopupWindow.isDestroyed()) downloadsPopupWindow.close()
    mainWindow = null
  })
}

function handleZoomShortcut(event, input, tabId) {
  if (input.type !== 'keyDown' || !(input.control || input.meta)) return false
  const key = String(input.key || '').toLowerCase()
  const code = String(input.code || '')
  const zoomIn = key === '+' || key === 'add' || (code === 'Equal' && input.shift) || code === 'NumpadAdd'
  const zoomOut = key === '-' || key === 'subtract' || code === 'Minus' || code === 'NumpadSubtract'
  const zoomReset = key === '0' || code === 'Digit0' || code === 'Numpad0'
  if (!zoomIn && !zoomOut && !zoomReset) return false
  event.preventDefault()
  const view = getView(tabId)
  if (!view || view.webContents.isDestroyed()) return true
  const current = view.webContents.getZoomFactor()
  const next = zoomReset ? 1 : Math.max(0.25, Math.min(3, current + (zoomIn ? 0.1 : -0.1)))
  view.webContents.setZoomFactor(next)
  sendToRenderer('nova:zoom-changed', { tabId: Number(tabId), factor: next })
  return true
}

function getView(tabId) { return views.get(String(tabId)) }function getView(tabId) { return views.get(String(tabId)) }

function ensureView(tabId, incognito = false) {
  const id = String(tabId)
  let view = views.get(id)
  if (view) return view
  view = new WebContentsView({
    webPreferences: { preload: path.join(__dirname, 'page-preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, backgroundThrottling: true, ...(incognito ? { partition: 'nova-incognito' } : {}) }
  })
  view.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return
    const key = String(input.key || '').toLowerCase()
    if ((input.control || input.meta) && key === 'r') {
      event.preventDefault()
      if (!view.webContents.isDestroyed()) view.webContents.reload()
      return
    }
    if (key === 'f12' || ((input.control || input.meta) && input.shift && key === 'i')) {
      event.preventDefault()
      if (view.webContents.isDevToolsOpened()) view.webContents.closeDevTools()
      else view.webContents.openDevTools({ mode:'detach' })
      return
    }
    if (!(input.control || input.meta)) return
    const code = String(input.code || '')
    if (key === 'f') {
      event.preventDefault()
      sendToRenderer('nova:find-shortcut', Number(id))
      return
    }
    if (handleZoomShortcut(event, input, Number(id))) return
  })
  if (incognito) incognitoTabIds.add(id)
  view.webContents.setWindowOpenHandler(({ url }) => {
    sendToRenderer('nova:new-tab-request', { url, incognito: incognitoTabIds.has(id) })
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
      template.push({ label: 'Open link in new tab', click: () => sendToRenderer('nova:new-tab-request', { url: params.linkURL, incognito: incognitoTabIds.has(id) }) })
      template.push({ label: 'Copy link address', click: () => clipboard.writeText(params.linkURL) })
    }
    if (params.selectionText) {
      if (template.length) template.push({ type: 'separator' })
      template.push({ label: 'Copy', role: 'copy' })
    }
    if (template.length) Menu.buildFromTemplate(template).popup({ window: mainWindow })
  })
  const publishAudioState = (audible = view.webContents.isCurrentlyAudible()) => {
    if (!view.webContents.isDestroyed()) sendToRenderer('nova:audio-state', { tabId: id, audible: Boolean(audible), muted: view.webContents.isAudioMuted() })
  }
  view.webContents.on('audio-state-changed', (_event, audible) => publishAudioState(audible))
  view.webContents.on('media-started-playing', () => publishAudioState(true))
  view.webContents.on('media-paused', () => publishAudioState(false))
  view.webContents.on('did-finish-load', () => publishAudioState())
  view.webContents.on('page-title-updated', (_event, title) => sendToRenderer('nova:page-title', { tabId: id, title }))
  view.webContents.on('page-favicon-updated', (_event, favicons) => {
    const favicon = Array.isArray(favicons) ? favicons[0] : undefined
    if (favicon) {
      pageFavicons.set(view.webContents.id, favicon)
      sendToRenderer('nova:page-favicon', { tabId: id, favicon })
    }
  })
  // Some sites do not emit page-favicon-updated reliably; read the icon after each page load.
  view.webContents.on('did-finish-load', async () => {
    try {
      const favicon = await view.webContents.executeJavaScript(`(() => {
        const icon = document.querySelector('link[rel~="icon"], link[rel="shortcut icon"]');
        return icon?.href || new URL('/favicon.ico', location.origin).href;
      })()`)
      if (favicon) {
        pageFavicons.set(view.webContents.id, favicon)
        sendToRenderer('nova:page-favicon', { tabId: id, favicon })
      }
    } catch {}
  })
  view.webContents.on('did-navigate', (_event, url) => sendToRenderer('nova:page-url', { tabId: id, url: bsuDisplayUrls.get(String(id)) || url }))
  view.webContents.on('did-navigate-in-page', (_event, url) => sendToRenderer('nova:page-url', { tabId: id, url: bsuDisplayUrls.get(String(id)) || url }))
  let crashRecoveryAttempted = false
  view.webContents.on('did-fail-load', (_event, code, description, validatedURL, isMainFrame) => {
    // Chromium reports -3 when a navigation is intentionally replaced or cancelled.
    if (isMainFrame && code !== -3) {
      sendToRenderer('nova:page-error', { tabId: id, description: description || 'The website could not be loaded.', url: validatedURL, errorCode: code })
    }
  })
  view.webContents.on('unresponsive', () => {
    console.warn(`Nova tab is temporarily unresponsive (${id}).`)
    sendToRenderer('nova:page-error', {
      tabId: id,
      description: 'This tab is temporarily unresponsive. Wait a moment, or switch tabs and return.',
      url: view.webContents.getURL(),
      unresponsive: true
    })
  })
  view.webContents.on('responsive', () => console.info(`Nova tab recovered (${id}).`))
  view.webContents.on('render-process-gone', (_event, details = {}) => {
    const reason = details.reason || 'crashed'
    console.error(`Nova tab renderer exited (${id}):`, reason, details.exitCode)
    sendToRenderer('nova:page-error', {
      tabId: id,
      description: reason === 'oom' ? 'This tab ran out of memory. Reload the tab to continue.' : 'This tab stopped responding or crashed. Reload it to continue.',
      url: view.webContents.getURL(),
      crashed: true
    })
    // Attempt one automatic recovery for the active tab. A second crash is left
    // to the user so a broken page cannot trigger an endless reload loop.
    if (!crashRecoveryAttempted && String(activeTabId) === id && !view.webContents.isDestroyed()) {
      crashRecoveryAttempted = true
      setTimeout(() => {
        if (String(activeTabId) === id && !view.webContents.isDestroyed()) {
          view.webContents.reload()
        }
      }, 900)
    }
  })
  view.webContents.on('did-finish-load', () => { crashRecoveryAttempted = false })
  views.set(id, view)
  return view
}

function activateView(tabId) {
  const id = tabId === null ? null : String(tabId)
  if (id && suspendedMemoryTabs.has(id)) {
    suspendedMemoryTabs.delete(id)
    const suspendedView = getView(id)
    if (suspendedView && !suspendedView.webContents.isDestroyed()) suspendedView.webContents.reload()
  }
  if (id) lastTabActiveAt.set(id, Date.now())
  if (!mainWindow) return
  // Only touch views currently attached to the window, not every open background tab.
  for (const attachedId of attachedViewIds) {
    if (attachedId === id) continue
    const view = views.get(attachedId)
    if (view && mainWindow.contentView.children.includes(view)) mainWindow.contentView.removeChildView(view)
    attachedViewIds.delete(attachedId)
  }
  if (id) {
    const view = views.get(id)
    if (view && !view.webContents.isDestroyed() && !attachedViewIds.has(id)) {
      mainWindow.contentView.addChildView(view)
      attachedViewIds.add(id)
    }
  }
  activeTabId = id
}

function runMemorySaver() {
  if (!memorySaverEnabled) return
  const now = Date.now()
  for (const [id, view] of views) {
    if (id === activeTabId || pinnedMemoryTabs.has(id) || suspendedMemoryTabs.has(id)) continue
    if (!view || view.webContents.isDestroyed() || view.webContents.isCurrentlyAudible()) continue
    const lastActive = lastTabActiveAt.get(id) || now
    if (now - lastActive < 10 * 60 * 1000) continue
    try { view.webContents.forcefullyCrashRenderer(); suspendedMemoryTabs.add(id) }
    catch (error) { console.warn('Could not suspend inactive tab:', error) }
  }
}
ipcMain.handle('nova:set-memory-saver', (_event, enabled) => {
  memorySaverEnabled = Boolean(enabled)
  if (memorySaverTimer) clearInterval(memorySaverTimer)
  memorySaverTimer = memorySaverEnabled ? setInterval(runMemorySaver, 30 * 1000) : null
  return { ok: true, enabled: memorySaverEnabled }
})
ipcMain.handle('nova:set-pinned-memory-tabs', (_event, ids) => {
  pinnedMemoryTabs.clear()
  for (const id of Array.isArray(ids) ? ids : []) pinnedMemoryTabs.add(String(id))
  return true
})

ipcMain.handle('nova:set-audio-muted', (_event, { tabId, muted }) => {
  const view = getView(tabId)
  if (!view || view.webContents.isDestroyed()) return { ok: false }
  view.webContents.setAudioMuted(Boolean(muted))
  sendToRenderer('nova:audio-state', { tabId: String(tabId), audible: view.webContents.isCurrentlyAudible(), muted: view.webContents.isAudioMuted() })
  return { ok: true, muted: view.webContents.isAudioMuted() }
})

ipcMain.handle('nova:navigate', async (_event, { tabId, url, incognito = false }) => {
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) throw new Error('Only HTTP and HTTPS websites are supported.')
  const view = ensureView(tabId, Boolean(incognito))
  activateView(tabId)
  bsuDisplayUrls.delete(String(tabId))
  bsuFilePaths.delete(String(tabId))
  await view.webContents.loadURL(url)
  return true
})
ipcMain.handle('nova:pick-bsu-file', async () => {
  const choice = await dialog.showOpenDialog(mainWindow, { title: 'Open BSU file', properties: ['openFile'], filters: [{ name: 'Browser Structure Unit', extensions: ['bsu'] }] })
  if (choice.canceled || !choice.filePaths[0]) return { cancelled: true }
  const filePath = choice.filePaths[0]
  const content = await fs.promises.readFile(filePath, 'utf8')
  return { cancelled: false, name: path.basename(filePath), path: filePath, content }
})
ipcMain.handle('nova:load-bsu', async (_event, { tabId, html, filename, incognito = false, filePath } = {}) => {
  if (typeof html !== 'string' || !html.startsWith('<!doctype html>') || html.length > 3_000_000) return { ok: false, message: 'Invalid BSU document.' }
  const view = ensureView(tabId, Boolean(incognito))
  activateView(tabId)
  const displayUrl = 'bsu://' + encodeURIComponent(String(filename || 'document.bsu'))
  bsuDisplayUrls.set(String(tabId), displayUrl)
  if (typeof filePath === 'string' && path.isAbsolute(filePath) && path.extname(filePath).toLowerCase() === '.bsu') bsuFilePaths.set(String(tabId), filePath)
  try {
    await view.webContents.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html))
    return { ok: true, url: displayUrl }
  } catch (error) {
    bsuDisplayUrls.delete(String(tabId))
    return { ok: false, message: error?.message || 'Could not render the BSU document.' }
  }
})
ipcMain.handle('nova:read-bsu-file', async (_event, tabId) => {
  const filePath = bsuFilePaths.get(String(tabId))
  if (!filePath) return { ok:false, message:'No BSU file is associated with this tab.' }
  try { return { ok:true, content:await fs.promises.readFile(filePath, 'utf8') } }
  catch (error) { return { ok:false, message:error?.message || 'Could not read the BSU file. Check that it still exists.' } }
})
ipcMain.handle('nova:activate-tab', (_event, tabId) => { activateView(tabId) })
ipcMain.handle('nova:toggle-dev-tools', (_event, tabId) => {
  const view = getView(tabId)
  if (!view || view.webContents.isDestroyed()) return { ok:false, message:'Open a website first to use Developer Tools.' }
  if (view.webContents.isDevToolsOpened()) view.webContents.closeDevTools()
  else view.webContents.openDevTools({ mode:'detach' })
  return { ok:true }
})
ipcMain.handle('nova:activate-split-tabs', (_event, tabIds) => {
  const ids = new Set((Array.isArray(tabIds) ? tabIds : []).map(String))
  if (!mainWindow) return false
  for (const attachedId of attachedViewIds) {
    if (ids.has(attachedId)) continue
    const view = views.get(attachedId)
    if (view && mainWindow.contentView.children.includes(view)) mainWindow.contentView.removeChildView(view)
    attachedViewIds.delete(attachedId)
  }
  for (const id of ids) {
    const view = views.get(id)
    if (view && !view.webContents.isDestroyed() && !attachedViewIds.has(id)) {
      mainWindow.contentView.addChildView(view)
      attachedViewIds.add(id)
    }
  }
  activeTabId = Array.from(ids)[0] || null
  return true
})
ipcMain.handle('nova:set-view-bounds', (_event, { tabId, bounds }) => {
  const view = getView(tabId)
  if (!view || !mainWindow || !mainWindow.contentView.children.includes(view)) return false
  view.setBounds({ x:Math.round(bounds.x), y:Math.round(bounds.y), width:Math.max(0,Math.round(bounds.width)), height:Math.max(0,Math.round(bounds.height)) })
  return true
})
ipcMain.handle('nova:close-tab', async (_event, tabId) => {
  const id = String(tabId)
  const view = views.get(id)
  if (!view) return
  if (mainWindow && mainWindow.contentView.children.includes(view)) mainWindow.contentView.removeChildView(view)
  bsuFilePaths.delete(id)
  bsuDisplayUrls.delete(id)
  attachedViewIds.delete(id)
  // Release per-tab metadata alongside the WebContents so closed tabs do not
  // leave favicon and activity records accumulating during long sessions.
  pageFavicons.delete(view.webContents.id)
  lastTabActiveAt.delete(id)
  pinnedMemoryTabs.delete(id)
  suspendedMemoryTabs.delete(id)
  view.webContents.close()
  views.delete(id)
  if (activeTabId === id) activeTabId = null
  if (incognitoTabIds.has(id)) {
    incognitoTabIds.delete(id)
    if (incognitoTabIds.size === 0) {
      try { const privateSession = session.fromPartition('nova-incognito'); await privateSession.clearStorageData(); await privateSession.clearCache() } catch (error) { console.error('Could not clear private session:', error) }
    }
  }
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
ipcMain.on('nova:show-downloads-page', () => sendToRenderer('nova:open-downloads-page'))
ipcMain.handle('nova:open-downloads-popup', (_event, downloads, automatic = false) => {
  if (!mainWindow) return
  if (downloadsPopupWindow && !downloadsPopupWindow.isDestroyed()) { if (automatic) { downloadsPopupWindow.focus(); return }; downloadsPopupWindow.close(); downloadsPopupWindow = null; return }
  const b = mainWindow.getBounds()
  downloadsPopupWindow = new BrowserWindow({ show:false, width:370, height:390, x:Math.max(b.x,b.x+b.width-390), y:b.y+112, parent:mainWindow, frame:false, resizable:false, movable:false, minimizable:false, maximizable:false, fullscreenable:false, skipTaskbar:true, alwaysOnTop:true, backgroundColor:'#1b2333', webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true} })
  const initial = JSON.stringify(sessionPopupDownloads.slice(0,5)).replace(/</g,'\\u003c')
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>*{box-sizing:border-box}html{background:transparent}body{margin:0;background:#1b2333;color:#edf0fa;font:12px Arial;padding:14px;animation:popupIn .18s cubic-bezier(.2,.8,.2,1) both;transform-origin:top right}@keyframes popupIn{from{opacity:0;transform:translateY(-9px) scale(.97)}to{opacity:1;transform:translateY(0) scale(1)}}header{display:flex;justify-content:space-between;align-items:center;padding-bottom:12px;border-bottom:1px solid #30394d}.meter{height:4px;background:#30394d;border-radius:8px;overflow:hidden;margin-top:7px}.meter i{display:block;height:100%;background:#8275ed;border-radius:8px;transition:width .12s linear}.status{line-height:1.4}button{border:1px solid #3a455b;background:#252e42;color:#dce2ef;border-radius:7px;padding:6px 9px;cursor:pointer}.item{display:flex;align-items:center;gap:10px;padding:12px 0;border-bottom:1px solid #2c3548}.ico{width:30px;height:30px;flex:0 0 30px;display:grid;place-items:center;background:#292f49;color:#a99df7;border-radius:9px;overflow:hidden}.ico img{width:20px;height:20px;object-fit:contain}.info{min-width:0;flex:1}.name{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.status{color:#9aa6bb;font-size:11px;margin-top:5px}.empty{text-align:center;color:#98a3b8;padding:32px 5px}</style></head><body><header><b>Recent downloads</b><button id="all">See all</button></header><div id="items"></div><script>
const rows=${initial};
const root=document.getElementById("items");
const rowNodes=new Map();
function size(n){return n>=1073741824?(n/1073741824).toFixed(2)+" GB":n>=1048576?(n/1048576).toFixed(1)+" MB":n>=1024?(n/1024).toFixed(0)+" KB":n+" B"}
function speed(n){return n>=1048576?(n/1048576).toFixed(2)+" MB/s":(n/1024).toFixed(0)+" KB/s"}
function status(x){if(x.state==="completed")return "Completed · "+size(x.total||x.received);if(x.state==="paused")return "Paused · "+size(x.received)+" downloaded";if(x.state==="interrupted")return "Interrupted · "+size(x.received)+" downloaded";let text=x.total>0?size(x.received)+" of "+size(x.total)+" · "+Math.round(x.percent||0)+"%":size(x.received)+" downloaded";if(x.speedBps>0)text+=" · "+speed(x.speedBps);if(x.remainingSeconds>0)text+=" · "+Math.ceil(x.remainingSeconds)+"s left";return text}
function createRow(x){
 const el=document.createElement("div");el.className="item";
 const ico=document.createElement("div");ico.className="ico";ico.textContent="↓";
 if(x.favicon){const img=document.createElement("img");img.src=x.favicon;img.alt="";img.onerror=()=>{img.remove();ico.textContent="↓"};ico.textContent="";ico.append(img)}
 const info=document.createElement("div");info.className="info";
 const name=document.createElement("div");name.className="name";name.textContent=x.filename;
 const st=document.createElement("div");st.className="status";
 const meter=document.createElement("div");meter.className="meter";
 const fill=document.createElement("i");meter.append(fill);
 info.append(name,st,meter);el.append(ico,info);
 const open=document.createElement("button");open.textContent="Open";open.hidden=true;open.onclick=()=>window.novaDesktop.openDownload(x.path);el.append(open);
 const nodes={el,ico,info,name,st,meter,fill,open};rowNodes.set(x.id,nodes);updateRow(x,nodes);return nodes
}
function updateRow(x,n){
 n.name.textContent=x.filename;n.st.textContent=status(x);
 const showProgress=x.state==="progressing"&&x.total>0;
 n.meter.hidden=!showProgress;
 if(showProgress)n.fill.style.width=Math.min(100,x.percent||0)+"%";
 n.open.hidden=!(x.state==="completed"&&!!x.path);
}
function addOrUpdate(x){
 let n=rowNodes.get(x.id);
 if(!n){n=createRow(x);root.prepend(n.el)}
 else updateRow(x,n);
 while(root.children.length>5){const last=root.lastElementChild;if(!last)break;const key=Array.from(rowNodes.entries()).find(([,v])=>v.el===last)?.[0];if(key!==undefined)rowNodes.delete(key);last.remove()}
 if(!root.children.length){const empty=document.createElement("div");empty.className="empty";empty.textContent="No downloads yet";root.append(empty)}
}
function updateAll(){if(!rows.length){const empty=document.createElement("div");empty.className="empty";empty.textContent="No downloads yet";root.append(empty);return}rows.slice(0,5).forEach(x=>{const n=createRow(x);root.append(n.el)})}
updateAll();
document.getElementById("all").onclick=()=>window.novaDesktop.showDownloadsPage();
let pending=new Map(),framePending=false;
window.novaDesktop.onDownloadUpdate(item=>{
 const index=rows.findIndex(x=>x.id===item.id);
 if(index>=0)rows[index]=Object.assign(rows[index],item);else rows.unshift(item);
 pending.set(item.id,item);
 if(!framePending){framePending=true;requestAnimationFrame(()=>{
   framePending=false;
   pending.forEach(x=>addOrUpdate(x));
   pending.clear();
 })}
});
</script></body></html>`;

  downloadsPopupWindow.on('blur', () => {
    if (downloadsPopupWindow && !downloadsPopupWindow.isDestroyed()) downloadsPopupWindow.close()
  })
  downloadsPopupWindow.on('closed',()=>{downloadsPopupWindow=null})
  const popupToShow = downloadsPopupWindow
  popupToShow.webContents.once('did-finish-load', () => {
    if (!popupToShow.isDestroyed()) {
      popupToShow.show()
      popupToShow.focus()
    }
  })
  popupToShow.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(html)).catch(error => {
    console.error('Could not load downloads popup:', error)
    if (!popupToShow.isDestroyed()) popupToShow.close()
  })
})
ipcMain.handle('nova:pause-download', (_event, id) => { const item = activeDownloads.get(String(id)); if (item && !item.isPaused()) item.pause() })
ipcMain.handle('nova:get-restored-downloads', () => Object.values(savedDownloads).map(meta => ({ id:meta.id, filename:meta.filename || path.basename(meta.path), url:meta.urlChain?.[meta.urlChain.length-1] || '', path:meta.path, received:meta.offset || 0, total:meta.length || 0, canResume:true, state:'interrupted' })))
ipcMain.handle('nova:resume-download', (_event, id) => {
  const key = String(id)
  const item = activeDownloads.get(key)
  if (item && item.canResume()) { item.resume(); return true }
  const meta = savedDownloads[key]
  if (!meta) return false
  try { session.defaultSession.createInterruptedDownload(meta); return true }
  catch (error) { console.error('Could not restore download:', error); return false }
})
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

app.setName('Nova Browser')

app.whenReady().then(() => {
  const permissionNames = new Set(['media','geolocation','notifications','clipboard-read'])
  const permissionStorePath = path.join(app.getPath('userData'), 'nova-site-permissions.json')
  let permissionDecisions = {}
  try { permissionDecisions = JSON.parse(fs.readFileSync(permissionStorePath, 'utf8')) || {} } catch {}
  const persistPermissionDecisions = () => { try { fs.mkdirSync(path.dirname(permissionStorePath), { recursive:true }); fs.writeFileSync(permissionStorePath, JSON.stringify(permissionDecisions, null, 2), { mode:0o600 }) } catch (error) { console.error('Could not save website permissions:', error) } }
  ipcMain.handle('nova:get-site-permissions', () => ({ ok:true, permissions:permissionDecisions }))
  ipcMain.handle('nova:set-site-permission', (_event, { origin, permission, allowed } = {}) => {
    if (typeof origin !== 'string' || typeof permission !== 'string' || !permissionNames.has(permission) || !(typeof allowed === 'boolean' || allowed === null)) return { ok:false, message:'Invalid website permission.' }
    try { const parsed = new URL(origin); if (!['http:','https:'].includes(parsed.protocol) || parsed.origin !== origin) return { ok:false, message:'Enter a valid website origin.' } } catch { return { ok:false, message:'Enter a valid website origin.' } }
    if (allowed === null) { if (permissionDecisions[origin]) { delete permissionDecisions[origin][permission]; if (!Object.keys(permissionDecisions[origin]).length) delete permissionDecisions[origin] } } else permissionDecisions[origin] = { ...(permissionDecisions[origin] || {}), [permission]:allowed }
    persistPermissionDecisions()
    return { ok:true, permissions:permissionDecisions }
  })
  ipcMain.handle('nova:remove-site-permissions', (_event, origin) => {
    if (typeof origin !== 'string' || !permissionDecisions[origin]) return { ok:false, message:'Website permissions not found.' }
    delete permissionDecisions[origin]
    persistPermissionDecisions()
    return { ok:true, permissions:permissionDecisions }
  })
  session.defaultSession.setPermissionRequestHandler(async (_webContents, permission, callback, details) => {
    if (!permissionNames.has(permission) || !mainWindow || mainWindow.isDestroyed()) return callback(false)
    const origin = details?.requestingUrl ? (()=>{try{return new URL(details.requestingUrl).origin}catch{return ''}})() : ''
    if (!origin) return callback(false)
    const saved = permissionDecisions[origin]?.[permission]
    if (typeof saved === 'boolean') return callback(saved)
    const labels = { media:'camera or microphone', geolocation:'your location', notifications:'notifications', 'clipboard-read':'clipboard access' }
    const answer = await dialog.showMessageBox(mainWindow, { type:'question', buttons:['Allow','Block'], defaultId:1, cancelId:1, title:'Website permission request', message:`Allow ${origin} to access ${labels[permission] || permission}?`, detail:'Your choice will be saved. You can change it later in Settings → Website permissions.' })
    const allowed = answer.response === 0
    permissionDecisions[origin] = { ...(permissionDecisions[origin] || {}), [permission]:allowed }
    persistPermissionDecisions()
    callback(allowed)
  })
  session.defaultSession.setPermissionCheckHandler((_webContents, permission, requestingOrigin) => permissionNames.has(permission) ? permissionDecisions[requestingOrigin]?.[permission] === true : false)
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, callback) => {
    if (!protectionEnabled || details.resourceType === 'mainFrame') return callback({})
    let hostname = ''
    try { hostname = new URL(details.url).hostname } catch {}
    if (!isBlockedAdOrTracker(hostname)) return callback({})
    protectionBlockedCount += 1
    sendToRenderer('nova:protection-stats', { enabled: protectionEnabled, blockedCount: protectionBlockedCount })
    callback({ cancel: true })
  })
  session.defaultSession.on('will-download', (_event, item, sourceWebContents) => {
    // Save downloads directly to the user's Downloads folder without showing a save dialog.
    const suggestedName = path.basename(item.getFilename()) || 'download'
    const downloadsDir = app.getPath('downloads')
    const ext = path.extname(suggestedName)
    const base = path.basename(suggestedName, ext)
    const reservedPaths = new Set([...activeDownloads.values()].map(activeItem => activeItem.getSavePath()).filter(Boolean))
    let targetPath = path.join(downloadsDir, suggestedName)
    let suffix = 1
    while (fs.existsSync(targetPath) || reservedPaths.has(targetPath)) {
      targetPath = path.join(downloadsDir, `${base} (${suffix})${ext}`)
      suffix += 1
    }
    item.setSavePath(targetPath)
    const restored = Object.values(savedDownloads).find(meta => meta.path === item.getSavePath() && meta.urlChain?.includes(item.getURL()))
    const id = restored?.id || (String(++downloadSequence) + '-' + Date.now())
    activeDownloads.set(id, item)
    // Persist once at start and on interruption/quit, not on every progress event.
    try { downloadMetadata(item, id) } catch (error) { console.error('Could not persist download metadata:', error) }
    let lastSampleBytes = item.getReceivedBytes()
    let lastSampleAt = Date.now()
    const publish = (state) => {
      const now = Date.now()
      const received = item.getReceivedBytes()
      const total = item.getTotalBytes()
      const elapsed = Math.max(0.05, (now - lastSampleAt) / 1000)
      const speedBps = Math.max(0, received - lastSampleBytes) / elapsed
      lastSampleBytes = received
      lastSampleAt = now
      const remainingSeconds = speedBps > 0 && total > received ? (total - received) / speedBps : null
      const percent = total > 0 ? Math.min(100, received / total * 100) : null
      const payload = { id, filename: item.getFilename(), url: item.getURL(), sourceUrl: sourceWebContents?.getURL?.() || '', favicon: sourceWebContents ? pageFavicons.get(sourceWebContents.id) || '' : '', path: item.getSavePath(), received, total, speedBps, remainingSeconds, percent, canResume: item.canResume(), state }
      sessionPopupDownloads = [payload, ...sessionPopupDownloads.filter(entry => entry.id !== id)].slice(0, 5)
      if (!dismissedDownloads.has(id)) {
        sendToRenderer('nova:download-update', payload)
        if (downloadsPopupWindow && !downloadsPopupWindow.isDestroyed()) downloadsPopupWindow.webContents.send('nova:download-update', payload)
      }
      return payload
    }
    const initialPayload = publish(item.isPaused() ? 'paused' : item.getState() === 'interrupted' ? 'interrupted' : 'progressing')
    if (!dismissedDownloads.has(id)) sendToRenderer('nova:auto-open-downloads-popup', initialPayload)
    item.on('updated', (_event, state) => publish(item.isPaused() ? 'paused' : state === 'interrupted' ? 'interrupted' : 'progressing'))
    item.once('done', (_event, state) => {
      if (state === 'completed') { delete savedDownloads[id]; persistDownloads() }
      else { try { downloadMetadata(item, id) } catch (error) { console.error('Could not persist interrupted download:', error) } }
      publish(state)
      activeDownloads.delete(id)
    })
    if (restored) setImmediate(() => { if (!item.isDone() && item.canResume()) item.resume() })
  })
  const siteAppArg = process.argv.find(arg => arg.startsWith('--nova-site-app='))
  const startupSiteUrl = siteAppArg ? siteAppArg.slice('--nova-site-app='.length) : ''
  let validStartupSiteUrl = false
  try { const parsedStartupUrl = new URL(startupSiteUrl); validStartupSiteUrl = parsedStartupUrl.protocol === 'http:' || parsedStartupUrl.protocol === 'https:' } catch {}
  if (validStartupSiteUrl) {
    createWindow()
    if (mainWindow) mainWindow.once('ready-to-show', () => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close() })
    void createSiteAppWindow(startupSiteUrl, (()=>{try{return new URL(startupSiteUrl).hostname}catch{return 'Website'}})())
  } else createWindow()
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow() })
})
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
app.on('before-quit', () => {
  if (downloadsPopupWindow && !downloadsPopupWindow.isDestroyed()) downloadsPopupWindow.close()
  for (const [id, item] of activeDownloads) {
    try {
      if (item.isDone()) continue
      if (item.isPaused()) {
        downloadMetadata(item, id)
      } else {
        item.pause()
        dismissedDownloads.add(String(id))
        delete savedDownloads[id]
      }
    } catch {}
  }
  persistDownloads()
  persistDismissedDownloads()
  for (const view of views.values()) if (!view.webContents.isDestroyed()) view.webContents.close()
  views.clear()
})
