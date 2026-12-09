import {
  ArrowLeftRight,
  Baby,
  Bike,
  BriefcaseBusiness,
  Car,
  CircleDashed,
  Clapperboard,
  Coffee,
  Dumbbell,
  Fuel,
  Gamepad2,
  Gift,
  GraduationCap,
  HandCoins,
  HeartPulse,
  House,
  PawPrint,
  PiggyBank,
  Plane,
  Receipt,
  Repeat,
  Shirt,
  ShoppingBag,
  ShoppingBasket,
  Smartphone,
  Sparkles,
  TrainFront,
  UtensilsCrossed,
  Wrench,
  type LucideIcon,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import type { Category } from '@/domain/types'

/** Explicit map keeps the bundle small (no "import all icons"). */
export const ICONS: Record<string, LucideIcon> = {
  ArrowLeftRight, Baby, Bike, BriefcaseBusiness, Car, CircleDashed, Clapperboard, Coffee, Dumbbell, Fuel,
  Gamepad2, Gift, GraduationCap, HandCoins, HeartPulse, House, PawPrint, PiggyBank, Plane, Receipt, Repeat,
  Shirt, ShoppingBag, ShoppingBasket, Smartphone, Sparkles, TrainFront, UtensilsCrossed, Wrench,
}

export function CategoryIcon({ category, size = 'md', className }: { category: Category; size?: 'sm' | 'md' | 'lg'; className?: string }) {
  const Icon = ICONS[category.icon] ?? CircleDashed
  const box = size === 'sm' ? 'size-6 rounded-md' : size === 'lg' ? 'size-10 rounded-xl' : 'size-8 rounded-lg'
  const icon = size === 'sm' ? 'size-3.5' : size === 'lg' ? 'size-5' : 'size-4'
  return (
    <span
      className={cn('inline-flex shrink-0 items-center justify-center', box, className)}
      style={{ backgroundColor: `color-mix(in oklch, ${category.color} 16%, transparent)`, color: category.color }}
    >
      <Icon className={icon} strokeWidth={2} />
    </span>
  )
}

export function CategoryBadge({ category, className }: { category: Category; className?: string }) {
  const Icon = ICONS[category.icon] ?? CircleDashed
  return (
    <span
      className={cn('inline-flex max-w-full items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap', className)}
      style={{ backgroundColor: `color-mix(in oklch, ${category.color} 14%, transparent)`, color: category.color }}
    >
      <Icon className="size-3 shrink-0" />
      <span className="truncate">{category.name}</span>
    </span>
  )
}
