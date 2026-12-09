import { useFinance } from '@/store/financeStore'
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue } from '@/components/ui/select'
import { CategoryIcon } from '@/components/common/CategoryIcon'
import { cn } from '@/lib/utils'

interface Props {
  value: string
  onChange: (id: string) => void
  className?: string
  placeholder?: string
  allowAll?: boolean
  size?: 'sm' | 'default'
  id?: string
}

const GROUPS = [
  { id: 'spending', label: 'Spending' },
  { id: 'income', label: 'Income' },
  { id: 'transfer', label: 'Transfers' },
] as const

export function CategorySelect({ value, onChange, className, placeholder = 'Category', allowAll, size = 'default', id }: Props) {
  const categories = useFinance((s) => s.categories)
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger id={id} size={size} className={cn('w-full', className)}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent className="max-h-80">
        {allowAll && (
          <>
            <SelectItem value="all">All categories</SelectItem>
            <SelectSeparator />
          </>
        )}
        {GROUPS.map((g) => {
          const items = categories.filter((c) => c.group === g.id)
          if (!items.length) return null
          return (
            <SelectGroup key={g.id}>
              <SelectLabel>{g.label}</SelectLabel>
              {items.map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  <CategoryIcon category={c} size="sm" className="size-5" />
                  {c.name}
                </SelectItem>
              ))}
            </SelectGroup>
          )
        })}
      </SelectContent>
    </Select>
  )
}
