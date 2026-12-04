-- Three more story worlds for the shelf's labels: Science, Health and Culture.
-- Studio stories (the stories table) may use them too.
alter table public.stories drop constraint if exists stories_category_check;
alter table public.stories add constraint stories_category_check
  check (category in ('Bedtime', 'Maths', 'Values', 'English', 'Fidel', 'Science', 'Health', 'Culture'));
