import { Fragment, type ReactNode } from 'react'

/**
 * Tiny, safe markdown subset for assistant answers: **bold**, _italic_ / *italic*,
 * "- " bullet lists and "1. " numbered lists. Renders React nodes only — never
 * injects HTML — so model output can't execute script.
 */
function inline(text: string): ReactNode[] {
  const out: ReactNode[] = []
  const re = /(\*\*[^*]+\*\*|_[^_]+_|\*[^*]+\*)/g
  let last = 0
  let m: RegExpExecArray | null
  let i = 0
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index))
    const token = m[0]
    if (token.startsWith('**')) out.push(<strong key={i++} className="font-semibold text-foreground">{token.slice(2, -2)}</strong>)
    else out.push(<em key={i++}>{token.slice(1, -1)}</em>)
    last = m.index + token.length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

export function RichText({ text }: { text: string }) {
  const blocks = text.split(/\n{2,}/)
  return (
    <div className="flex flex-col gap-2.5">
      {blocks.map((block, bi) => {
        const lines = block.split('\n')
        const nodes: ReactNode[] = []
        let list: { ordered: boolean; items: string[] } | null = null
        const flush = () => {
          if (!list) return
          const items = list.items.map((it, k) => <li key={k}>{inline(it)}</li>)
          nodes.push(
            list.ordered ? (
              <ol key={nodes.length} className="ml-5 list-decimal space-y-1">{items}</ol>
            ) : (
              <ul key={nodes.length} className="ml-5 list-disc space-y-1 marker:text-muted-foreground">{items}</ul>
            ),
          )
          list = null
        }
        for (const line of lines) {
          const bullet = /^\s*[-•]\s+(.*)$/.exec(line)
          const num = /^\s*\d+\.\s+(.*)$/.exec(line)
          if (bullet || num) {
            const ordered = !!num
            if (!list || list.ordered !== ordered) {
              flush()
              list = { ordered, items: [] }
            }
            list.items.push((bullet ?? num)![1])
          } else {
            flush()
            if (line.trim()) nodes.push(<p key={nodes.length}>{inline(line)}</p>)
          }
        }
        flush()
        return <Fragment key={bi}>{nodes}</Fragment>
      })}
    </div>
  )
}
