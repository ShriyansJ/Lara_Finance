import { useEffect } from 'react'
import { useFinance } from '@/store/financeStore'

/** Applies the theme preference to <html> and follows the OS setting for "system". */
export function useApplyTheme() {
  const theme = useFinance((s) => s.settings.theme)
  useEffect(() => {
    const root = document.documentElement
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () => {
      const dark = theme === 'dark' || (theme === 'system' && media.matches)
      root.classList.toggle('dark', dark)
    }
    apply()
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [theme])
}

/** Resolved dark/light for the current preference (re-renders when it changes). */
export function useIsDark() {
  const theme = useFinance((s) => s.settings.theme)
  if (theme === 'system') return typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches
  return theme === 'dark'
}
