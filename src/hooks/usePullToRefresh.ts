import { useEffect, useRef, useState, type RefObject } from 'react'

/** How far (in px, after resistance) you must pull before letting go refreshes. */
export const PULL_THRESHOLD = 64
const MAX_PULL = 96

/**
 * Phone-style pull to refresh on a scrolling container: drag down while at the
 * very top, let go past the threshold, and `onRefresh` runs. Touch only, so it
 * never interferes with a mouse or trackpad.
 */
export function usePullToRefresh(ref: RefObject<HTMLElement | null>, onRefresh: () => Promise<unknown>) {
  const [pull, setPull] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  const latest = useRef({ onRefresh, refreshing })
  latest.current = { onRefresh, refreshing }

  useEffect(() => {
    const el = ref.current
    if (!el) return
    let startY: number | null = null
    let distance = 0

    const onStart = (e: TouchEvent) => {
      if (latest.current.refreshing || el.scrollTop > 0 || e.touches.length !== 1) return
      startY = e.touches[0].clientY
      distance = 0
    }
    const onMove = (e: TouchEvent) => {
      if (startY === null) return
      const dy = e.touches[0].clientY - startY
      if (dy <= 0 || el.scrollTop > 0) {
        startY = dy <= 0 ? startY : null
        if (distance) setPull((distance = 0))
        return
      }
      // Pulling down at the top: take over from the browser's bounce.
      if (e.cancelable) e.preventDefault()
      distance = Math.min(MAX_PULL, dy * 0.5)
      setPull(distance)
    }
    const onEnd = () => {
      if (startY === null) return
      startY = null
      const go = distance >= PULL_THRESHOLD
      distance = 0
      if (!go) return setPull(0)
      setRefreshing(true)
      setPull(PULL_THRESHOLD)
      void latest.current
        .onRefresh()
        .catch(() => undefined)
        .finally(() => {
          setRefreshing(false)
          setPull(0)
        })
    }

    el.addEventListener('touchstart', onStart, { passive: true })
    el.addEventListener('touchmove', onMove, { passive: false })
    el.addEventListener('touchend', onEnd)
    el.addEventListener('touchcancel', onEnd)
    return () => {
      el.removeEventListener('touchstart', onStart)
      el.removeEventListener('touchmove', onMove)
      el.removeEventListener('touchend', onEnd)
      el.removeEventListener('touchcancel', onEnd)
    }
  }, [ref])

  return { pull, refreshing }
}
