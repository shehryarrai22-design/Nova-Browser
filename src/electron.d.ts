export {}
declare global {
  interface Window {
    novaDesktop?: {
      isDesktop: true
      navigate: (tabId: number, url: string) => Promise<boolean>\n      pickBSUFile: () => Promise<{ cancelled: boolean; name: string; content: string } | { cancelled: true }>\n      loadBSU: (tabId: number, html: string, filename: string, incognito?: boolean) => Promise<{ ok: boolean; url?: string; message?: string }>
      activateTab: (tabId: number | null) => Promise<void>
      closeTab: (tabId: number) => Promise<void>
      setBounds: (bounds: { x: number; y: number; width: number; height: number }) => Promise<void>
      back: (tabId: number) => Promise<void>
      forward: (tabId: number) => Promise<void>
      reload: (tabId: number) => Promise<void>
      openExternal: (url: string) => Promise<void>
      onPageTitle: (callback: (data: { tabId: string; title: string }) => void) => () => void
      onPageFavicon: (callback: (data: { tabId: string; favicon: string }) => void) => () => void
      onPageUrl: (callback: (data: { tabId: string; url: string }) => void) => () => void
      onPageError: (callback: (data: { tabId: string; description: string; url: string }) => void) => () => void
      onNewTabRequest: (callback: (data: { url: string }) => void) => () => void
      onWindowResize: (callback: () => void) => () => void
    }
  }
}
