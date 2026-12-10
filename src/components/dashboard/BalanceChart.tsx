import { useState } from 'react'
import { endOfMonth, endOfWeek, format } from 'date-fns'
import { Bar, CartesianGrid, Cell, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { Granularity, RangePreset, SeriesPoint } from '@/domain/finance'
import { AXIS_TICK, GRID_STROKE, TooltipCard, axisMoney } from '@/components/charts/ChartParts'

interface Point extends SeriesPoint {
  spendingNeg: number
}

/** Hatched fill patterns for the highlighted column (decorative; colour + direction carry the meaning). */
const patterns = (
  <defs>
    {(['income', 'spend'] as const).map((k) => (
      <pattern key={k} id={`hatch-${k}`} patternUnits="userSpaceOnUse" width="7" height="7" patternTransform="rotate(45)">
        <rect width="7" height="7" fill={`var(--series-${k})`} />
        <rect width="2" height="7" fill="rgb(255 255 255 / 0.22)" />
      </pattern>
    ))}
  </defs>
)

interface Props {
  data: Point[]
  granularity: Granularity
  preset: RangePreset
  view: 'bars' | 'line'
  weekStartsOn: 0 | 1
}

/** The chart on the balance card. On its own so touching it redraws only the chart. */
export default function BalanceChart({ data, granularity, preset, view, weekStartsOn }: Props) {
  const [hover, setHover] = useState<number | null>(null)
  // Highlight the hovered column, or the most recent one with activity.
  const lastActive = data.reduce((found, p, i) => (p.income || p.spending ? i : found), data.length - 1)
  const active = hover ?? lastActive
  const title = (p: Point) =>
    granularity === 'day'
      ? format(p.start, 'EEEE, d MMM yyyy')
      : granularity === 'week'
        ? `${format(p.start, 'd MMM')} – ${format(endOfWeek(p.start, { weekStartsOn }), 'd MMM yyyy')}`
        : format(endOfMonth(p.start), 'MMMM yyyy')
  const xFmt = (label: string, i: number) => (granularity === 'day' && preset === '7d' ? format(data[i]?.start ?? new Date(), 'EEE') : label)

  return (
    <ResponsiveContainer width="100%" height="100%">
      <ComposedChart
        data={data}
        stackOffset="sign"
        margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
        barCategoryGap={data.length > 14 ? '18%' : '28%'}
        onMouseMove={(s) => setHover(typeof s?.activeTooltipIndex === 'number' ? s.activeTooltipIndex : null)}
        onMouseLeave={() => setHover(null)}
      >
        {patterns}
        <CartesianGrid vertical={false} stroke={GRID_STROKE} strokeDasharray="4 6" />
        <XAxis dataKey="label" tick={AXIS_TICK} tickLine={false} axisLine={false} tickFormatter={xFmt} interval="preserveStartEnd" minTickGap={14} />
        <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} tickFormatter={axisMoney} width={56} />
        <ReferenceLine y={0} stroke="var(--muted-foreground)" strokeOpacity={0.35} />
        <Tooltip
          cursor={{ fill: 'var(--foreground)', opacity: 0.04, radius: 10 }}
          content={({ active: a, payload }) => {
            if (!a || !payload?.length) return null
            const p = payload[0].payload as Point
            return (
              <TooltipCard
                title={title(p)}
                rows={[
                  { label: 'Saved', value: p.net, color: 'var(--series-save)' },
                  { label: 'Income', value: p.income, color: 'var(--series-income)' },
                  { label: 'Expenses', value: p.spending, color: 'var(--series-spend)' },
                ]}
              />
            )
          }}
        />
        {view === 'bars' && (
          <Bar dataKey="income" stackId="flow" radius={[8, 8, 0, 0]} maxBarSize={44} isAnimationActive={false}>
            {data.map((p, i) => (
              <Cell key={p.key} fill={i === active ? 'url(#hatch-income)' : 'var(--series-income)'} fillOpacity={i === active ? 1 : 0.5} />
            ))}
          </Bar>
        )}
        {view === 'bars' && (
          <Bar dataKey="spendingNeg" stackId="flow" radius={[0, 0, 8, 8]} maxBarSize={44} isAnimationActive={false}>
            {data.map((p, i) => (
              <Cell key={p.key} fill={i === active ? 'url(#hatch-spend)' : 'var(--series-spend)'} fillOpacity={i === active ? 1 : 0.5} />
            ))}
          </Bar>
        )}
        {view === 'line' && <Line type="monotone" dataKey="income" stroke="var(--series-income)" strokeWidth={2} dot={false} isAnimationActive={false} />}
        {view === 'line' && <Line type="monotone" dataKey="spendingNeg" stroke="var(--series-spend)" strokeWidth={2} dot={false} isAnimationActive={false} />}
        <Line type="monotone" dataKey="net" stroke="var(--series-save)" strokeWidth={2} dot={{ r: 2.5, strokeWidth: 0, fill: 'var(--series-save)' }} activeDot={{ r: 4, stroke: 'var(--card)', strokeWidth: 2 }} isAnimationActive={false} />
      </ComposedChart>
    </ResponsiveContainer>
  )
}
