-- Refresh built-in category colours for the lime theme (only where unchanged).

update public.categories set color = '#a3e635' where is_default and id = 'groceries' and color = '#34d399';
update public.categories set color = '#facc15' where is_default and id = 'eating_out' and color = '#f59e0b';
update public.categories set color = '#f9a8d4' where is_default and id = 'shopping' and color = '#f472b6';
update public.categories set color = '#5eead4' where is_default and id = 'transport' and color = '#38bdf8';
update public.categories set color = '#fde68a' where is_default and id = 'fuel' and color = '#facc15';
update public.categories set color = '#a8a29e' where is_default and id = 'bills' and color = '#94a3b8';
update public.categories set color = '#d9f99d' where is_default and id = 'rent' and color = '#818cf8';
update public.categories set color = '#c4b5fd' where is_default and id = 'entertainment' and color = '#e879f9';
update public.categories set color = '#7dd3fc' where is_default and id = 'subscriptions' and color = '#60a5fa';
update public.categories set color = '#34d399' where is_default and id = 'travel' and color = '#2dd4bf';
update public.categories set color = '#fca5a5' where is_default and id = 'health' and color = '#f87171';
update public.categories set color = '#86efac' where is_default and id = 'education' and color = '#4ade80';
update public.categories set color = '#78716c' where is_default and id = 'other' and color = '#a1a1aa';
update public.categories set color = '#84cc16' where is_default and id = 'salary' and color = '#22c55e';
update public.categories set color = '#bef264' where is_default and id = 'other_income' and color = '#86efac';
update public.categories set color = '#57534e' where is_default and id = 'transfers' and color = '#71717a';

-- New users get the new colours.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id) values (new.id);
  insert into public.user_settings (user_id) values (new.id);
  insert into public.categories (user_id, id, name, icon, color, category_group, is_default) values
    (new.id, 'groceries',     'Groceries',     'ShoppingBasket',    '#a3e635', 'spending', true),
    (new.id, 'eating_out',    'Eating out',    'UtensilsCrossed',   '#facc15', 'spending', true),
    (new.id, 'takeaways',     'Takeaways',     'Bike',              '#fb923c', 'spending', true),
    (new.id, 'shopping',      'Shopping',      'ShoppingBag',       '#f9a8d4', 'spending', true),
    (new.id, 'transport',     'Transport',     'TrainFront',        '#5eead4', 'spending', true),
    (new.id, 'fuel',          'Fuel',          'Fuel',              '#fde68a', 'spending', true),
    (new.id, 'bills',         'Bills',         'Receipt',           '#a8a29e', 'spending', true),
    (new.id, 'rent',          'Rent',          'House',             '#d9f99d', 'spending', true),
    (new.id, 'entertainment', 'Entertainment', 'Clapperboard',      '#c4b5fd', 'spending', true),
    (new.id, 'gaming',        'Gaming',        'Gamepad2',          '#a78bfa', 'spending', true),
    (new.id, 'subscriptions', 'Subscriptions', 'Repeat',            '#7dd3fc', 'spending', true),
    (new.id, 'travel',        'Travel',        'Plane',             '#34d399', 'spending', true),
    (new.id, 'health',        'Health',        'HeartPulse',        '#fca5a5', 'spending', true),
    (new.id, 'education',     'Education',     'GraduationCap',     '#86efac', 'spending', true),
    (new.id, 'other',         'Other',         'CircleDashed',      '#78716c', 'spending', true),
    (new.id, 'salary',        'Salary',        'BriefcaseBusiness', '#84cc16', 'income',   true),
    (new.id, 'other_income',  'Other income',  'HandCoins',         '#bef264', 'income',   true),
    (new.id, 'transfers',     'Transfers',     'ArrowLeftRight',    '#57534e', 'transfer', true);
  return new;
end;
$$;
