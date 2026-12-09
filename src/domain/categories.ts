import type { Category } from './types'

/** Built-in categories. Users can rename/recolour these and add their own. */
export const DEFAULT_CATEGORIES: Category[] = [
  { id: 'groceries', name: 'Groceries', icon: 'ShoppingBasket', color: '#f43f5e', group: 'spending', isDefault: true },
  { id: 'eating_out', name: 'Eating out', icon: 'UtensilsCrossed', color: '#facc15', group: 'spending', isDefault: true },
  { id: 'takeaways', name: 'Takeaways', icon: 'Bike', color: '#fb923c', group: 'spending', isDefault: true },
  { id: 'shopping', name: 'Shopping', icon: 'ShoppingBag', color: '#f9a8d4', group: 'spending', isDefault: true },
  { id: 'transport', name: 'Transport', icon: 'TrainFront', color: '#5eead4', group: 'spending', isDefault: true },
  { id: 'fuel', name: 'Fuel', icon: 'Fuel', color: '#fde68a', group: 'spending', isDefault: true },
  { id: 'bills', name: 'Bills', icon: 'Receipt', color: '#a8a29e', group: 'spending', isDefault: true },
  { id: 'rent', name: 'Rent', icon: 'House', color: '#818cf8', group: 'spending', isDefault: true },
  { id: 'entertainment', name: 'Entertainment', icon: 'Clapperboard', color: '#c4b5fd', group: 'spending', isDefault: true },
  { id: 'gaming', name: 'Gaming', icon: 'Gamepad2', color: '#a78bfa', group: 'spending', isDefault: true },
  { id: 'subscriptions', name: 'Subscriptions', icon: 'Repeat', color: '#7dd3fc', group: 'spending', isDefault: true },
  { id: 'travel', name: 'Travel', icon: 'Plane', color: '#34d399', group: 'spending', isDefault: true },
  { id: 'health', name: 'Health', icon: 'HeartPulse', color: '#fca5a5', group: 'spending', isDefault: true },
  { id: 'education', name: 'Education', icon: 'GraduationCap', color: '#86efac', group: 'spending', isDefault: true },
  { id: 'other', name: 'Other', icon: 'CircleDashed', color: '#78716c', group: 'spending', isDefault: true },
  { id: 'salary', name: 'Salary', icon: 'BriefcaseBusiness', color: '#fb7185', group: 'income', isDefault: true },
  { id: 'other_income', name: 'Other income', icon: 'HandCoins', color: '#fda4af', group: 'income', isDefault: true },
  { id: 'transfers', name: 'Transfers', icon: 'ArrowLeftRight', color: '#57534e', group: 'transfer', isDefault: true },
]

export const FALLBACK_CATEGORY_ID = 'other'
export const TRANSFER_CATEGORY_ID = 'transfers'

/** Palette offered when creating a custom category. */
export const CATEGORY_COLOR_CHOICES = [
  '#e11d48', '#f43f5e', '#fb7185', '#fda4af', '#f9a8d4', '#c4b5fd', '#a78bfa',
  '#818cf8', '#7dd3fc', '#5eead4', '#34d399', '#facc15', '#fb923c', '#a8a29e',
]

/** Lime colours from before the cherry theme (v4), so unchanged built-in categories can be refreshed. */
export const LIME_DEFAULT_COLORS: Record<string, string> = { groceries: '#a3e635', rent: '#d9f99d', salary: '#84cc16', other_income: '#bef264' }

/** Colours used by earlier versions, so unchanged built-in categories can be refreshed. */
export const PREVIOUS_DEFAULT_COLORS: Record<string, string> = {"groceries": "#34d399", "eating_out": "#f59e0b", "takeaways": "#fb923c", "shopping": "#f472b6", "transport": "#38bdf8", "fuel": "#facc15", "bills": "#94a3b8", "rent": "#818cf8", "entertainment": "#e879f9", "gaming": "#a78bfa", "subscriptions": "#60a5fa", "travel": "#2dd4bf", "health": "#f87171", "education": "#4ade80", "other": "#a1a1aa", "salary": "#22c55e", "other_income": "#86efac", "transfers": "#71717a"}

export const CATEGORY_ICON_CHOICES = [
  'ShoppingBasket', 'UtensilsCrossed', 'Bike', 'ShoppingBag', 'TrainFront', 'Fuel', 'Receipt', 'House',
  'Clapperboard', 'Gamepad2', 'Repeat', 'Plane', 'HeartPulse', 'GraduationCap', 'CircleDashed',
  'BriefcaseBusiness', 'HandCoins', 'Gift', 'PawPrint', 'Baby', 'Dumbbell', 'Shirt', 'Wrench', 'Car',
  'Coffee', 'Smartphone', 'Sparkles', 'PiggyBank',
]
