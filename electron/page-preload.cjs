const { ipcRenderer } = require('electron')

// Forward clicks from the native webpage layer so browser overlays can dismiss.
window.addEventListener('pointerdown', () => {
  ipcRenderer.send('nova:page-pointer-down')
}, true)
