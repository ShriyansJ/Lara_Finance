/**
 * The Lara photos you can choose from (Settings → General → Lara photo).
 *
 * To add a built-in one: put the image in src/assets/lara/ (about 900px JPEG),
 * import it below and add an entry. `face` is the centre of her face as a
 * percentage of the image's width and height, so every screen can frame it
 * (logo, sign-in photo, Face ID circle).
 *
 * People can also add their own photos. Those are resized and kept only on this
 * device (IndexedDB); they are never uploaded anywhere.
 *
 * The choice is kept on this device too (it's needed on the sign-in screen,
 * before you're signed in). The home-screen app icon can't change from inside
 * the app, so it stays as it was installed.
 */
import { useSyncExternalStore, type CSSProperties } from 'react'
import redHair from '@/assets/lara/red-hair.jpg'
import blackWaves from '@/assets/lara/black-waves.jpg'
import cherryStraight from '@/assets/lara/cherry-straight.jpg'
import glam from '@/assets/lara/glam.jpg'
import redWaves from '@/assets/lara/red-waves.jpg'
import fairy from '@/assets/lara/fairy.jpg'
import glasses from '@/assets/lara/glasses.jpg'
import shades from '@/assets/lara/shades.jpg'
import twoTone from '@/assets/lara/two-tone.jpg'
import flash from '@/assets/lara/flash.jpg'
import jewels from '@/assets/lara/jewels.jpg'
import brunette from '@/assets/lara/brunette.jpg'

export interface LaraPhoto {
  id: string
  label: string
  src: string
  /** Centre of her face, in % of the image's width (x) and height (y). */
  face: { x: number; y: number }
  /** Added by the person on this device (can be removed). */
  custom?: boolean
}

export const LARA_PHOTOS: LaraPhoto[] = [
  { id: 'red-hair', label: 'Red hair', src: redHair, face: { x: 54, y: 32 } },
  { id: 'black-waves', label: 'Black waves', src: blackWaves, face: { x: 50, y: 29 } },
  { id: 'cherry-straight', label: 'Cherry straight', src: cherryStraight, face: { x: 46, y: 33 } },
  { id: 'glam', label: 'Glam', src: glam, face: { x: 54, y: 42 } },
  { id: 'red-waves', label: 'Red waves', src: redWaves, face: { x: 54, y: 31 } },
  { id: 'fairy', label: 'Fairy', src: fairy, face: { x: 49, y: 32 } },
  { id: 'glasses', label: 'Glasses', src: glasses, face: { x: 50, y: 40 } },
  { id: 'shades', label: 'Shades', src: shades, face: { x: 33, y: 40 } },
  { id: 'two-tone', label: 'Two-tone', src: twoTone, face: { x: 55, y: 43 } },
  { id: 'flash', label: 'Flash', src: flash, face: { x: 68, y: 47 } },
  { id: 'jewels', label: 'Jewels', src: jewels, face: { x: 53, y: 35 } },
  { id: 'brunette', label: 'Brunette', src: brunette, face: { x: 48, y: 35 } },
]

export const SHUFFLE = 'shuffle'
export const MAX_CUSTOM_PHOTOS = 12
const KEY = 'lara.photo'

// ── Store: the saved choice + this device's own photos ──────────────────────

interface Snapshot {
  choice: string
  photos: LaraPhoto[]
}

let custom: LaraPhoto[] = []
let snapshot: Snapshot = { choice: readChoice(), photos: LARA_PHOTOS }
const listeners = new Set<() => void>()

function readChoice(): string {
  try {
    return localStorage.getItem(KEY) ?? LARA_PHOTOS[0].id
  } catch {
    return LARA_PHOTOS[0].id
  }
}

function emit() {
  snapshot = { choice: readChoice(), photos: [...LARA_PHOTOS, ...custom] }
  listeners.forEach((l) => l())
}

/** Every photo you can pick: the built-in ones, then this device's own. */
export function allPhotos(): LaraPhoto[] {
  return snapshot.photos
}

/** The saved choice: a photo id, or "shuffle" (a different photo each day). */
export function getPhotoChoice(): string {
  const c = snapshot.choice
  return c === SHUFFLE || snapshot.photos.some((p) => p.id === c) ? c : LARA_PHOTOS[0].id
}

export function setPhotoChoice(choice: string) {
  try {
    localStorage.setItem(KEY, choice)
  } catch {
    /* storage unavailable: the choice lasts until the app is closed */
  }
  emit()
}

/** Which photo to show for a choice. "Shuffle" picks one per calendar day, so it doesn't change mid-day. */
export function resolvePhoto(choice: string, now = new Date(), photos: LaraPhoto[] = LARA_PHOTOS): LaraPhoto {
  if (choice === SHUFFLE) {
    const dayNumber = Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86_400_000)
    return photos[dayNumber % photos.length]
  }
  return photos.find((p) => p.id === choice) ?? LARA_PHOTOS[0]
}

const subscribe = (l: () => void) => {
  listeners.add(l)
  const onStorage = (e: StorageEvent) => e.key === KEY && emit()
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(l)
    window.removeEventListener('storage', onStorage)
  }
}

const getChoiceSnapshot = () => getPhotoChoice()
const getPhotosSnapshot = () => snapshot.photos

export function usePhotoChoice(): string {
  return useSyncExternalStore(subscribe, getChoiceSnapshot, getChoiceSnapshot)
}

export function useLaraPhotos(): LaraPhoto[] {
  return useSyncExternalStore(subscribe, getPhotosSnapshot, getPhotosSnapshot)
}

export function useLaraPhoto(): LaraPhoto {
  const choice = usePhotoChoice()
  const photos = useLaraPhotos()
  return resolvePhoto(choice, new Date(), photos)
}

// ── Your own photos (kept only on this device) ──────────────────────────────

interface StoredPhoto {
  id: string
  label: string
  blob: Blob
  face: { x: number; y: number }
  addedAt: string
}

const DB = 'lara-photos'
const STORE = 'custom'

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' })
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

async function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb()
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = run(db.transaction(STORE, mode).objectStore(STORE))
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
  } finally {
    db.close()
  }
}

function toPhoto(s: StoredPhoto): LaraPhoto {
  return { id: s.id, label: s.label, src: URL.createObjectURL(s.blob), face: s.face, custom: true }
}

async function loadCustomPhotos() {
  if (typeof indexedDB === 'undefined') return
  try {
    const rows = await tx<StoredPhoto[]>('readonly', (s) => s.getAll())
    rows.sort((a, b) => a.addedAt.localeCompare(b.addedAt))
    custom = rows.map(toPhoto)
    emit()
  } catch {
    /* private mode or storage blocked: only the built-in photos are available */
  }
}
void loadCustomPhotos()

/** Shrink a picked image to at most `max` px on its longest side, as a JPEG. */
export async function shrinkImage(file: Blob, max = 900): Promise<Blob> {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85))
  if (!blob) throw new Error('Could not read that image')
  return blob
}

/** Save one of your own photos on this device and switch to it. */
export async function addCustomPhoto(blob: Blob, face: { x: number; y: number }): Promise<LaraPhoto> {
  if (custom.length >= MAX_CUSTOM_PHOTOS) throw new Error(`You can keep up to ${MAX_CUSTOM_PHOTOS} of your own photos.`)
  const used = new Set(custom.map((p) => p.label))
  let n = custom.length + 1
  while (used.has(`My photo ${n}`)) n++
  const stored: StoredPhoto = {
    id: `custom-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    label: `My photo ${n}`,
    blob,
    face: { x: Math.round(face.x), y: Math.round(face.y) },
    addedAt: new Date().toISOString(),
  }
  await tx('readwrite', (s) => s.put(stored))
  const photo = toPhoto(stored)
  custom = [...custom, photo]
  setPhotoChoice(photo.id)
  return photo
}

/** Remove one of your own photos from this device. */
export async function removeCustomPhoto(id: string) {
  await tx('readwrite', (s) => s.delete(id))
  const gone = custom.find((p) => p.id === id)
  if (gone) URL.revokeObjectURL(gone.src)
  custom = custom.filter((p) => p.id !== id)
  if (readChoice() === id) setPhotoChoice(LARA_PHOTOS[0].id)
  else emit()
}

// ── Framing ─────────────────────────────────────────────────────────────────

/** object-position that keeps her face in view when the photo is cropped to fill a box. */
export function photoPosition(p: LaraPhoto): string {
  return `${p.face.x}% ${p.face.y}%`
}

/**
 * Style for an <img class="size-full object-cover"> inside a round/rounded box,
 * zoomed in on her face and centred on it. The zoom is raised if needed so the
 * photo always covers the box edge to edge.
 */
export function faceZoomStyle(p: LaraPhoto, zoom: number): CSSProperties {
  const x = Math.min(95, Math.max(5, p.face.x))
  const y = Math.min(95, Math.max(5, p.face.y))
  const z = Math.max(zoom, 50 / x, 50 / (100 - x), 50 / y, 50 / (100 - y))
  return {
    transformOrigin: `${x}% ${y}%`,
    transform: `translate(${50 - x}%, ${50 - y}%) scale(${z.toFixed(3)})`,
  }
}
