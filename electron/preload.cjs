const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('novaDesktop', {
  isDesktop: true,
  getPasswords: () => ipcRenderer.invoke('nova:get-passwords'),
  savePassword: (item) => ipcRenderer.invoke('nova:save-password', item),
  deletePassword: (id) => ipcRenderer.invoke('nova:delete-password', id),
  copyText: (value) => ipcRenderer.invoke('nova:copy-text', value),
  getCookies: () => ipcRenderer.invoke('nova:get-cookies'),
  removeCookie: (item) => ipcRenderer.invoke('nova:remove-cookie', item),
  removeAllCookies: () => ipcRenderer.invoke('nova:remove-all-cookies'),
  clearBrowsingData: (options) => ipcRenderer.invoke('nova:clear-browsing-data', options),
  getSitePermissions: () => ipcRenderer.invoke('nova:get-site-permissions'),
  setSitePermission: (details) => ipcRenderer.invoke('nova:set-site-permission', details),
  removeSitePermissions: (origin) => ipcRenderer.invoke('nova:remove-site-permissions', origin),
  setReaderMode: (tabId, enabled) => ipcRenderer.invoke('nova:set-reader-mode', { tabId, enabled }),
  openFindBar: (tabId) => ipcRenderer.invoke('nova:open-find-bar', tabId),
  toggleDevTools: (tabId) => ipcRenderer.invoke('nova:toggle-dev-tools', tabId),
  onFindShortcut: (callback) => { const listener = (_event, tabId) => callback(tabId); ipcRenderer.on('nova:find-shortcut', listener); return () => ipcRenderer.removeListener('nova:find-shortcut', listener) },
  getZoom: (tabId) => ipcRenderer.invoke('nova:get-zoom', tabId),
  setZoom: (tabId, factor) => ipcRenderer.invoke('nova:set-zoom', { tabId, factor }),
  onZoomChanged: (callback) => { const listener = (_event, data) => callback(data); ipcRenderer.on('nova:zoom-changed', listener); return () => ipcRenderer.removeListener('nova:zoom-changed', listener) },
  printPage: (tabId) => ipcRenderer.invoke('nova:print-page', tabId),
  savePagePdf: (tabId) => ipcRenderer.invoke('nova:save-page-pdf', tabId),
  toggleFullscreen: () => ipcRenderer.invoke('nova:toggle-fullscreen'),
  captureScreenshot: (tabId) => ipcRenderer.invoke('nova:capture-screenshot', tabId),
  savePageOffline: (tabId) => ipcRenderer.invoke('nova:save-page-offline', tabId),
  startPictureInPicture: (tabId) => ipcRenderer.invoke('nova:picture-in-picture', tabId),
  installSiteApp: (details) => ipcRenderer.invoke('nova:install-site-app', details),
  setAudioMuted: (tabId, muted) => ipcRenderer.invoke('nova:set-audio-muted', { tabId, muted }),
  setMemorySaver: (enabled) => ipcRenderer.invoke('nova:set-memory-saver', enabled),
  setPinnedMemoryTabs: (ids) => ipcRenderer.invoke('nova:set-pinned-memory-tabs', ids),
  onAudioState: (callback) => { const listener = (_event, data) => callback(data); ipcRenderer.on('nova:audio-state', listener); return () => ipcRenderer.removeListener('nova:audio-state', listener) },
  setProtectionEnabled: (enabled) => ipcRenderer.invoke('nova:set-protection-enabled', enabled),
  getProtectionStats: () => ipcRenderer.invoke('nova:get-protection-stats'),
  onProtectionStats: (callback) => {
    const listener = (_event, data) => callback(data)
    ipcRenderer.on('nova:protection-stats', listener)
    return () => ipcRenderer.removeListener('nova:protection-stats', listener)
  },
  navigate: (tabId, url, incognito = false) => ipcRenderer.invoke('nova:navigate', { tabId, url, incognito }),
  pickBSUFile: () => ipcRenderer.invoke('nova:pick-bsu-file'),
  loadBSU: (tabId, html, filename, incognito = false, filePath) => ipcRenderer.invoke('nova:load-bsu', { tabId, html, filename, incognito, filePath }),
  readBSUFile: (tabId) => ipcRenderer.invoke('nova:read-bsu-file', tabId),
  activateTab: (tabId) => ipcRenderer.invoke('nova:activate-tab', tabId),
  activateSplitTabs: (tabIds) => ipcRenderer.invoke('nova:activate-split-tabs', tabIds),
  setViewBounds: (tabId, bounds) => ipcRenderer.invoke('nova:set-view-bounds', { tabId, bounds }),
  closeTab: (tabId) => ipcRenderer.invoke('nova:close-tab', tabId),
  setBounds: (bounds) => ipcRenderer.invoke('nova:set-bounds', bounds),
  back: (tabId) => ipcRenderer.invoke('nova:back', tabId),
  forward: (tabId) => ipcRenderer.invoke('nova:forward', tabId),
  reload: (tabId) => ipcRenderer.invoke('nova:reload', tabId),
  openExternal: (url) => ipcRenderer.invoke('nova:open-external', url),
  openDownload: (filePath) => ipcRenderer.invoke('nova:open-download', filePath),
  openDownloadsPopup: (downloads, automatic = false) => ipcRenderer.invoke('nova:open-downloads-popup', downloads, automatic),
  onAutoOpenDownloadsPopup: (callback) => { const listener=(_event, data)=>callback(data); ipcRenderer.on('nova:auto-open-downloads-popup',listener); return ()=>ipcRenderer.removeListener('nova:auto-open-downloads-popup',listener) },
  showDownloadsPage: () => ipcRenderer.send('nova:show-downloads-page'),
  onDownloadsPage: (callback) => { const listener=()=>callback(); ipcRenderer.on('nova:open-downloads-page',listener); return ()=>ipcRenderer.removeListener('nova:open-downloads-page',listener) },
  pauseDownload: (id) => ipcRenderer.invoke('nova:pause-download', id),
  resumeDownload: (id) => ipcRenderer.invoke('nova:resume-download', id),
  getRestoredDownloads: () => ipcRenderer.invoke('nova:get-restored-downloads'),
  removeDownloadHistory: (id) => ipcRenderer.invoke('nova:remove-download-history', id),
  clearDownloadHistory: (ids) => ipcRenderer.invoke('nova:clear-download-history', ids),
  showDownload: (filePath) => ipcRenderer.invoke('nova:show-download', filePath),
  openDownloadsFolder: () => ipcRenderer.invoke('nova:open-downloads-folder'),
  onDownloadUpdate: (callback) => {
    const listener = (_event, data) => callback(data)
    ipcRenderer.on('nova:download-update', listener)
    return () => ipcRenderer.removeListener('nova:download-update', listener)
  },
  onPageTitle: (callback) => {
    const listener = (_event, data) => callback(data)
    ipcRenderer.on('nova:page-title', listener)
    return () => ipcRenderer.removeListener('nova:page-title', listener)
  },
  onPageFavicon: (callback) => {
    const listener = (_event, data) => callback(data)
    ipcRenderer.on('nova:page-favicon', listener)
    return () => ipcRenderer.removeListener('nova:page-favicon', listener)
  },
  onPageUrl: (callback) => {
    const listener = (_event, data) => callback(data)
    ipcRenderer.on('nova:page-url', listener)
    return () => ipcRenderer.removeListener('nova:page-url', listener)
  },
  onPageError: (callback) => {
    const listener = (_event, data) => callback(data)
    ipcRenderer.on('nova:page-error', listener)
    return () => ipcRenderer.removeListener('nova:page-error', listener)
  },
  onNewTabRequest: (callback) => {
    const listener = (_event, data) => callback(data)
    ipcRenderer.on('nova:new-tab-request', listener)
    return () => ipcRenderer.removeListener('nova:new-tab-request', listener)
  },
  onPagePointerDown: (callback) => { const listener = () => callback(); ipcRenderer.on('nova:page-pointer-down', listener); return () => ipcRenderer.removeListener('nova:page-pointer-down', listener) },
  onWindowResize: (callback) => {
    const listener = () => callback()
    ipcRenderer.on('nova:window-resized', listener)
    return () => ipcRenderer.removeListener('nova:window-resized', listener)
  }
})
