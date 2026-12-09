import { useSyncExternalStore } from 'react'

/**
 * "Hide amounts": blurs every money figure (and chart axes / tooltips) so you
 * can open Lara in public. Remembered per device. Implemented as a class on
 * <html> plus CSS in index.css, so it covers every screen at once.
 */

const KEY = 'lara.hide-amounts'
const CLASS = 'hide-amounts'
const listeners = new Set<() => void>()

function read(): boolean {
  try {
    return localStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}

let hidden = read()
if (typeof document !== 'undefined') document.documentElement.classList.toggle(CLASS, hidden)

export function setAmountsHidden(value: boolean) {
  hidden = value
  try {
    localStorage.setItem(KEY, value ? '1' : '0')
  } catch {
    /* not remembered, still applied for this session */
  }
  document.documentElement.classList.toggle(CLASS, value)
  listeners.forEach((l) => l())
}

export function useAmountsHidden(): boolean {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => hidden,
    () => false,
  )
}
