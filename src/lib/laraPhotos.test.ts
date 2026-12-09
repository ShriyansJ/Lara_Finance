import { describe, expect, it } from 'vitest'
import { LARA_PHOTOS, SHUFFLE, faceZoomStyle, resolvePhoto } from './laraPhotos'

describe('Lara photos', () => {
  it('every photo has a usable face position', () => {
    for (const p of LARA_PHOTOS) {
      expect(p.face.x).toBeGreaterThan(0)
      expect(p.face.x).toBeLessThan(100)
      expect(p.face.y).toBeGreaterThan(0)
      expect(p.face.y).toBeLessThan(100)
    }
    expect(new Set(LARA_PHOTOS.map((p) => p.id)).size).toBe(LARA_PHOTOS.length)
  })

  it('falls back to the first photo for an unknown choice', () => {
    expect(resolvePhoto('deleted-photo').id).toBe(LARA_PHOTOS[0].id)
  })

  it('shuffle keeps the same photo all day and is always a real photo', () => {
    const morning = resolvePhoto(SHUFFLE, new Date(2026, 11, 9, 7))
    const night = resolvePhoto(SHUFFLE, new Date(2026, 11, 9, 23))
    expect(morning.id).toBe(night.id)
    expect(LARA_PHOTOS).toContain(morning)
  })

  it('shuffle includes your own photos when given them', () => {
    const mine = { id: 'custom-1', label: 'My photo 1', src: 'blob:x', face: { x: 50, y: 40 }, custom: true }
    const all = [...LARA_PHOTOS, mine]
    const seen = new Set<string>()
    for (let d = 1; d <= all.length; d++) seen.add(resolvePhoto(SHUFFLE, new Date(2026, 0, d, 12), all).id)
    expect(seen.has('custom-1')).toBe(true)
    expect(resolvePhoto('custom-1', new Date(), all)).toBe(mine)
  })

  it('keeps an extreme face position inside the photo', () => {
    const t = faceZoomStyle({ id: 'x', label: 'x', src: '', face: { x: 1, y: 99 } }, 1.4).transform as string
    expect(t).toContain('translate(45%, -45%)')
  })

  it('zooms in on the face but never leaves a gap at the edges', () => {
    const p = { id: 'x', label: 'x', src: '', face: { x: 54, y: 32 } }
    const t = faceZoomStyle(p, 1.2).transform as string
    const z = parseFloat(/scale\(([\d.]+)\)/.exec(t)![1])
    expect(z).toBeCloseTo(50 / 32, 2) // 1.2 would leave a gap at the top, so it's raised
    expect(t).toContain('translate(-4%, 18%)')
  })
})
