/**
 * Open a web page in the user's default browser.
 * Desktop: via the Tauri opener plugin (https only). Web: a new tab.
 */
export async function openExternal(url: string) {
  if (!/^https:\/\//i.test(url)) throw new Error('Only secure (https) links can be opened')
  if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
    const { openUrl } = await import('@tauri-apps/plugin-opener')
    await openUrl(url)
    return
  }
  window.open(url, '_blank', 'noopener,noreferrer')
}
