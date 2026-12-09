import { Landmark, Wallet } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { BankId } from '@/domain/types'

/**
 * Simple brand-coloured marks for each bank. These are original monograms in
 * each bank's brand colour, not reproductions of the banks' trademarked logos.
 */
export const BANKS: Record<BankId, { name: string; bg: string; fg: string; letter: string }> = {
  monzo: { name: 'Monzo', bg: '#ff4f40', fg: '#ffffff', letter: 'M' },
  revolut: { name: 'Revolut', bg: '#0a0a0b', fg: '#ffffff', letter: 'R' },
  santander: { name: 'Santander', bg: '#ec0000', fg: '#ffffff', letter: 'S' },
  starling: { name: 'Starling', bg: '#6935d3', fg: '#ffffff', letter: 'S' },
  natwest: { name: 'NatWest', bg: '#42145f', fg: '#ffffff', letter: 'NW' },
  lloyds: { name: 'Lloyds', bg: '#006a4d', fg: '#ffffff', letter: 'L' },
  hsbc: { name: 'HSBC UK', bg: '#db0011', fg: '#ffffff', letter: 'H' },
  nationwide: { name: 'Nationwide', bg: '#0b2265', fg: '#ffffff', letter: 'N' },
  barclays: { name: 'Barclays', bg: '#00aeef', fg: '#ffffff', letter: 'B' },
  chase: { name: 'Chase', bg: '#0b4ea2', fg: '#ffffff', letter: 'C' },
  manual: { name: 'Manual', bg: '#3f3f46', fg: '#ffffff', letter: '' },
}

/** Every bank in the order it is offered in pickers ("manual" last). */
export const BANK_ORDER = Object.keys(BANKS) as BankId[]

export function BankLogo({ bank, size = 'md', className }: { bank: BankId; size?: 'sm' | 'md' | 'lg'; className?: string }) {
  const b = BANKS[bank]
  const dim = size === 'sm' ? 'size-6 text-[11px] rounded-md' : size === 'lg' ? 'size-11 text-lg rounded-xl' : 'size-8 text-sm rounded-lg'
  return (
    <span
      aria-label={b.name}
      className={cn(
        'inline-flex shrink-0 items-center justify-center font-bold tracking-tight ring-1 ring-white/10 ring-inset',
        dim,
        className,
      )}
      style={{ backgroundColor: b.bg, color: b.fg }}
    >
      {bank === 'manual' ? <Wallet className="size-[55%]" /> : bank === 'santander' ? <SantanderMark /> : b.letter || <Landmark className="size-[55%]" />}
    </span>
  )
}

function SantanderMark() {
  // Abstract flame-like mark (not the official logo).
  return (
    <svg viewBox="0 0 24 24" className="size-[60%]" fill="currentColor" aria-hidden>
      <path d="M12 3c.6 2.2 2.8 3.4 2.8 6 0 1.3-.6 2.2-1.4 2.9.1-1.6-.6-2.7-1.4-3.6-.4 1.7-2.1 2.6-2.1 4.6 0 .8.3 1.5.7 2-2.6-.5-4.6-2.2-4.6-4.6C6 6.3 10.6 6 12 3Z" opacity=".95" />
      <path d="M4 15.5c2.2 1.6 5 2.4 8 2.4s5.8-.8 8-2.4V18c-2.2 1.7-5 2.6-8 2.6S6.2 19.7 4 18v-2.5Z" />
    </svg>
  )
}
