-- Each edit is a new revision. Reading a report never inserts charges.
create table public.finance_expense_items (
  id uuid not null,
  revision integer not null check (revision > 0),
  title text not null check (length(trim(title)) between 1 and 90),
  category text not null check (category in ('Packaging','Testing','Website','Marketing','Payment fees','Supplies','Utilities','Other overhead')),
  amount numeric(12,2) not null check (amount between 0.01 and 999999999.99),
  starts_on date not null check (starts_on between date '2000-01-01' and date '2099-12-31'),
  monthly boolean not null default false,
  ends_on date check (ends_on is null or (monthly and ends_on between starts_on and date '2099-12-31')),
  note text not null default '' check (length(note)<=300),
  voided boolean not null default false,
  entered_at timestamptz not null default now(),
  entered_by uuid references auth.users(id) on delete set null,
  primary key (id,revision)
);
-- A zero override skips just one bill. NULL restores the scheduled amount.
create table public.finance_expense_overrides (
  expense_id uuid not null,
  item_revision integer not null,
  period date not null check (extract(day from period)=1),
  revision integer not null check (revision>0),
  amount numeric(12,2) check (amount between 0 and 999999999.99),
  entered_at timestamptz not null default now(),
  entered_by uuid references auth.users(id) on delete set null,
  foreign key (expense_id,item_revision) references public.finance_expense_items(id,revision),
  primary key (expense_id,period,revision)
);
create index finance_override_parent on public.finance_expense_overrides(expense_id,item_revision);
create index finance_override_actor on public.finance_expense_overrides(entered_by);
create index finance_expense_actor on public.finance_expense_items(entered_by);
alter table public.finance_expense_items enable row level security;
alter table public.finance_expense_overrides enable row level security;
revoke all on public.finance_expense_items, public.finance_expense_overrides from public,anon,authenticated,service_role;
grant select,insert on public.finance_expense_items, public.finance_expense_overrides to service_role;

-- Anchor every occurrence to the original date. Jan 31 -> Feb 28/29 -> Mar 31.
-- Generate at most one upcoming charge per rule, never include it in profit.
create function public.finance_expense_report() returns jsonb
language sql stable security invoker set search_path='' as $$
with base as materialized (
  select public.finance_snapshot() report, (now() at time zone 'America/Phoenix')::date today
), items as (
  select distinct on (id) id, revision, title, category, amount, starts_on, monthly, ends_on, note, voided
  from public.finance_expense_items order by id,revision desc
), adjustments as (
  select distinct on (expense_id,period) expense_id,period,amount,revision
  from public.finance_expense_overrides order by expense_id,period,revision desc
), dates as (
  select i.id,i.amount,i.monthly,b.today,d.due
  from items i cross join base b
  cross join lateral generate_series(0,case when i.monthly then
    greatest(0, (extract(year from b.today)-extract(year from i.starts_on))::int*12
      + (extract(month from b.today)-extract(month from i.starts_on))::int + 1)
    else 0 end) n
  cross join lateral (select (i.starts_on + n * interval '1 month')::date due) d
  where not i.voided and (i.ends_on is null or d.due<=i.ends_on)
), charges as (
  select d.id,d.due,coalesce(a.amount,d.amount) amount,
    a.amount is not null adjusted,coalesce(a.revision,0) revision
  from dates d left join adjustments a on d.monthly and a.expense_id=d.id
    and a.period=date_trunc('month',d.due::timestamp)::date
  where d.due<=d.today
), upcoming as (
  select id,min(due) next_due from dates where due>today group by id
), monthly_cost as (
  select to_char(due,'YYYY-MM') as month,sum(amount) amount
  from charges where amount>0 group by 1
), original as (
  select m->>'month' as month, m, coalesce((m->>'expenses')::numeric,0) as previous
  from base cross join lateral jsonb_array_elements(report->'months') m
), combined as (
  select coalesce(o.month,c.month) as month, coalesce(o.m,'{}'::jsonb) ||
    jsonb_build_object('month',coalesce(o.month,c.month),'previous_expenses',coalesce(o.previous,0),
      'expenses',coalesce(o.previous,0)+coalesce(c.amount,0)) as summary
  from original o full join monthly_cost c using (month)
)
select report || jsonb_build_object(
  'asOf',today,
  'months',coalesce((select jsonb_agg(summary order by month) from combined),'[]'),
  'expenseItems',coalesce((select jsonb_agg(to_jsonb(i)||jsonb_build_object('next_due',u.next_due)
      order by i.starts_on desc,i.title,i.id) from items i left join upcoming u on i.id=u.id),'[]'),
  'charges',coalesce((select jsonb_agg(c order by c.due desc,c.id) from charges c),'[]')
) from base
$$;
revoke all on function public.finance_expense_report() from public,anon,authenticated;
grant execute on function public.finance_expense_report() to service_role;
