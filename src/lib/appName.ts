/**
 * The app's display name (Settings → General → Appearance → App name).
 *
 * Shown everywhere the app mentions itself, and in the window / browser tab title.
 * Never write the name by hand in visible text: use useAppName() or getAppName().
 * Kept on this device, like the photo, because the sign-in screen needs it before
 * you're signed in. The home-screen icon's name is set
 * by the phone when the app is installed, so it can't follow this.
 */
import { useEffect, useSyncExternalStore } from 'react'

export const DEFAULT_APP_NAME = 'Lara'
export const MAX_APP_NAME = 20
const KEY = 'lara.app-name'
const listeners = new Set<() => void>()

/** Tidy a typed name: no control characters, single spaces, at most MAX_APP_NAME characters. Empty means the default. */
export function cleanAppName(input: string): string {
  // eslint-disable-next-line no-control-regex
  const tidy = input.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim()
  return [...tidy].slice(0, MAX_APP_NAME).join('').trim() || DEFAULT_APP_NAME
}

export function getAppName(): string {
  try {
    return cleanAppName(localStorage.getItem(KEY) ?? '')
  } catch {
    return DEFAULT_APP_NAME
  }
}

/** How the phone's own settings list the app: the installed name, which a rename in here can't change. */
export function installedAppName(): string {
  return getAppName() === DEFAULT_APP_NAME ? DEFAULT_APP_NAME : `${DEFAULT_APP_NAME} (its home-screen name)`
}

export function setAppName(name: string) {
  const clean = cleanAppName(name)
  try {
    if (clean === DEFAULT_APP_NAME) localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, clean)
  } catch {
    /* storage unavailable: lasts until the app is closed */
  }
  listeners.forEach((l) => l())
}

const subscribe = (l: () => void) => {
  listeners.add(l)
  const onStorage = (e: StorageEvent) => e.key === KEY && l()
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(l)
    window.removeEventListener('storage', onStorage)
  }
}

export function useAppName(): string {
  return useSyncExternalStore(subscribe, getAppName, getAppName)
}

/** Keeps the browser tab / window title in step with the chosen name. */
export function useAppNameTitle() {
  const name = useAppName()
  useEffect(() => {
    document.title = name
    // The desktop app's window title (Tauri) doesn't follow the page title by itself.
    if ('__TAURI_INTERNALS__' in window) {
      import('@tauri-apps/api/window').then(({ getCurrentWindow }) => getCurrentWindow().setTitle(name)).catch(() => {})
    }
  }, [name])
}

/** Font size class for the big wordmark so longer names still fit on a phone. */
export function wordmarkSize(name: string): string {
  const n = [...name].length
  if (n <= 8) return 'text-[44px] md:text-6xl'
  if (n <= 13) return 'text-[36px] md:text-5xl'
  return 'text-[28px] md:text-4xl'
}
