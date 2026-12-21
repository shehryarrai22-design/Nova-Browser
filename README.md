# Nova Browser

Nova Browser has a web preview and an Electron desktop application.

## Web preview

```bash
npm install
npm run dev
```

Open the local URL printed by Vite (normally `http://localhost:5173`).

The web preview provides the browser interface, local bookmarks and history. Some sites block iframe previews, which is a limitation of running inside another browser.

## Desktop development

Install dependencies, then run:

```bash
npm install
npm run dev:desktop
```

This starts the Vite interface and opens the Electron desktop shell. In desktop mode, websites are loaded in native Chromium-backed `WebContentsView` instances rather than embedded iframes.

The desktop foundation currently includes:
- Secure Electron window with context isolation and Node integration disabled
- Native Chromium website surfaces
- Separate native web contents per Nova tab
- Address-bar navigation, back/forward, and reload bridge
- Native page title and URL updates
- Initial packaging configuration for Windows, macOS and Linux

## Build installers

Run the matching command on the target operating system:

```bash
npm run dist:win
npm run dist:mac
npm run dist:linux
```

Windows builds an NSIS installer, macOS builds a DMG, and Linux builds AppImage and DEB packages. Platform signing/notarization and final testing are still required before public release.

## Project languages

- **BSU** — Browser Structure Unit
- **BSC** — Browser Style Code
- **BPL** — Browser Programming Language
