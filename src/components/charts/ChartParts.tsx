import type { ReactNode } from 'react'
import { formatMoney } from '@/lib/money'

/** Shared chart styling — recessive grid/axes, text in text tokens. */
export const AXIS_TICK = { fill: 'var(--muted-foreground)', fontSize: 11 }
export const GRID_STROKE = 'var(--chart-grid)'

export const axisMoney = (v: number) => (v === 0 ? '£0' : formatMoney(v, 'GBP', { compact: true }))

interface TooltipRow {
  label: string
  value: number
  color?: string
}

export function TooltipCard({ title, rows, footer }: { title: ReactNode; rows: TooltipRow[]; footer?: ReactNode }) {
  return (
    <div className="min-w-40 rounded-lg border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-xl">
      <p className="mb-1.5 font-medium">{title}</p>
      <div className="flex flex-col gap-1">
        {rows.map((r) => (
          <div key={r.label} className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 text-muted-foreground">
              {r.color && <span className="size-2 rounded-full" style={{ backgroundColor: r.color }} />}
              {r.label}
            </span>
            <span className="sensitive tabular font-semibold">{formatMoney(r.value)}</span>
          </div>
        ))}
      </div>
      {footer && <div className="mt-1.5 border-t pt-1.5 text-muted-foreground">{footer}</div>}
    </div>
  )
}

export function LegendDot({ color, label }: { color: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
      <span className="size-2 rounded-full" style={{ backgroundColor: color }} />
      {label}
    </span>
  )
}
