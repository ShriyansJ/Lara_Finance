/**
 * The midnight "you spent £X yesterday" notification, on this device.
 *
 * The device registers with its maker's push service and hands Lara's server
 * the resulting address. The server does the rest (server/dailySpend.ts), so it
 * works with the app closed. On iPhone this only exists inside the Home Screen app.
 */
import { bankApi } from '@/data/bankApi'
import { getAppName, installedAppName } from './appName'

const PUBLIC_KEY = import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined

export type NotificationSupport = 'ready' | 'blocked' | 'needs_home_screen' | 'unsupported'

export const inDesktopApp = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window

export function notificationSupport(): NotificationSupport {
  if (typeof window === 'undefined' || inDesktopApp() || !PUBLIC_KEY) return 'unsupported'
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    return /iPhone|iPad|iPod/.test(navigator.userAgent) ? 'needs_home_screen' : 'unsupported'
  }
  return Notification.permission === 'denied' ? 'blocked' : 'ready'
}

const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/London'

async function currentSubscription(): Promise<PushSubscription | null> {
  if (notificationSupport() !== 'ready' || Notification.permission !== 'granted') return null
  const reg = await navigator.serviceWorker.getRegistration()
  return (await reg?.pushManager.getSubscription()) ?? null
}

export async function isDailySpendOn(): Promise<boolean> {
  return !!(await currentSubscription().catch(() => null))
}

/** Call straight from a tap: phones only show the permission question then. */
export async function enableDailySpend(): Promise<void> {
  const permission = await Notification.requestPermission()
  if (permission !== 'granted') throw new Error(`Notifications are turned off for ${getAppName()}. Allow them in your phone’s Settings → Notifications → ${installedAppName()}.`)
  const reg = await navigator.serviceWorker.getRegistration()
  if (!reg) throw new Error(`${getAppName()} is still finishing setting up on this device. Close it, open it again and retry.`)
  // Start clean: an old registration may have been made with a different server key.
  await (await reg.pushManager.getSubscription())?.unsubscribe()
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: PUBLIC_KEY! })
  try {
    await bankApi.pushSubscribe(sub.toJSON(), timeZone(), true)
  } catch (e) {
    await sub.unsubscribe().catch(() => undefined)
    throw e
  }
}

export async function disableDailySpend(): Promise<void> {
  const sub = await currentSubscription()
  if (!sub) return
  // Stops delivery on this device even if the server can't be reached (it then forgets the address by itself).
  await sub.unsubscribe()
  await bankApi.pushUnsubscribe(sub.endpoint).catch(() => undefined)
}

/** On opening the app: keep the server's copy current (phones renew addresses, people travel). */
export async function refreshDailySpend(): Promise<void> {
  const sub = await currentSubscription().catch(() => null)
  if (sub) await bankApi.pushSubscribe(sub.toJSON(), timeZone(), false).catch(() => undefined)
}
