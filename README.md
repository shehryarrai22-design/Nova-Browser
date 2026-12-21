# Nova Browser

Nova Browser is being developed web-first. This repository currently contains the first interactive web preview of its browser interface.

## Run locally

```bash
npm install
npm run dev
```

Open the local URL printed by Vite (normally `http://localhost:5173`).

## Current web preview

- Browser-style tab strip with new-tab and close-tab controls
- Address bar with website URL detection and Google search
- Back, forward, reload and home controls
- New-tab homepage with search and quick links
- Local bookmarks and browsing history (stored in browser local storage)
- Settings page and responsive layout
- Website preview in an embedded frame, with an option to open a site in a separate tab

## Important web-preview limitation

A website running inside another browser cannot fully replace a real browser. Many sites block embedded frames, and a web page cannot control browser-level features such as private windows, system downloads, extensions, certificate handling or full browser permissions. Those capabilities require the later Chromium-based desktop application.

## Roadmap

1. Improve and test the web interface.
2. Build the desktop shell with Electron and Chromium.
3. Add desktop browser features and packaging for Windows, macOS and Linux.
4. Design and integrate BSU (Browser Structure Unit), BSC (Browser Style Code) and BPL (Browser Programming Language).

## Project languages

- **BSU** — Browser Structure Unit
- **BSC** — Browser Style Code
- **BPL** — Browser Programming Language
