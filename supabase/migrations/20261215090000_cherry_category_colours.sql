-- Cherry theme: replace the lime built-in category colours (only where you haven't changed them).

update public.categories set color = '#f43f5e' where is_default and id = 'groceries' and color = '#a3e635';
update public.categories set color = '#818cf8' where is_default and id = 'rent' and color = '#d9f99d';
update public.categories set color = '#fb7185' where is_default and id = 'salary' and color = '#84cc16';
update public.categories set color = '#fda4af' where is_default and id = 'other_income' and color = '#bef264';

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
    (new.id, 'groceries',     'Groceries',     'ShoppingBasket',    '#f43f5e', 'spending', true),
    (new.id, 'eating_out',    'Eating out',    'UtensilsCrossed',   '#facc15', 'spending', true),
    (new.id, 'takeaways',     'Takeaways',     'Bike',              '#fb923c', 'spending', true),
    (new.id, 'shopping',      'Shopping',      'ShoppingBag',       '#f9a8d4', 'spending', true),
    (new.id, 'transport',     'Transport',     'TrainFront',        '#5eead4', 'spending', true),
    (new.id, 'fuel',          'Fuel',          'Fuel',              '#fde68a', 'spending', true),
    (new.id, 'bills',         'Bills',         'Receipt',           '#a8a29e', 'spending', true),
    (new.id, 'rent',          'Rent',          'House',             '#818cf8', 'spending', true),
    (new.id, 'entertainment', 'Entertainment', 'Clapperboard',      '#c4b5fd', 'spending', true),
    (new.id, 'gaming',        'Gaming',        'Gamepad2',          '#a78bfa', 'spending', true),
    (new.id, 'subscriptions', 'Subscriptions', 'Repeat',            '#7dd3fc', 'spending', true),
    (new.id, 'travel',        'Travel',        'Plane',             '#34d399', 'spending', true),
    (new.id, 'health',        'Health',        'HeartPulse',        '#fca5a5', 'spending', true),
    (new.id, 'education',     'Education',     'GraduationCap',     '#86efac', 'spending', true),
    (new.id, 'other',         'Other',         'CircleDashed',      '#78716c', 'spending', true),
    (new.id, 'salary',        'Salary',        'BriefcaseBusiness', '#fb7185', 'income',   true),
    (new.id, 'other_income',  'Other income',  'HandCoins',         '#fda4af', 'income',   true),
    (new.id, 'transfers',     'Transfers',     'ArrowLeftRight',    '#57534e', 'transfer', true);
  return new;
end;
$$;
