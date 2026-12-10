import { startTransition, useEffect, useState } from 'react'

/**
 * False for the first frame, then true. Lets a screen show its numbers straight
 * away and draw the slow parts (charts) a moment later, without holding up taps.
 */
export function useAfterPaint(): boolean {
  const [painted, setPainted] = useState(false)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const frame = requestAnimationFrame(() => {
      timer = setTimeout(() => startTransition(() => setPainted(true)))
    })
    return () => {
      cancelAnimationFrame(frame)
      clearTimeout(timer)
    }
  }, [])
  return painted
}
