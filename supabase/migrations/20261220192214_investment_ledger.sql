-- Purchase cash outlays are separate from sold-vial costs and expenses.
create table public.finance_investments (
  id uuid not null,
  revision integer not null check (revision>0),
  title text not null check (length(trim(title)) between 1 and 90),
  category text not null check (category in ('Inventory','Equipment','Other')),
  paid_on date,
  amount numeric(12,2) not null check (amount between 0.01 and 999999999.99),
  freight numeric(12,2) not null default 0 check (freight between 0 and amount),
  note text not null default '' check (length(note)<=300),
  voided boolean not null default false,
  entered_at timestamptz not null default now(),
  entered_by uuid references auth.users(id) on delete set null,
  primary key (id,revision)
);
create index finance_investments_actor on public.finance_investments(entered_by);
alter table public.finance_investments enable row level security;
revoke all on public.finance_investments from public,anon,authenticated,service_role;
grant select,insert on public.finance_investments to service_role;

create function public.finance_investment_ledger() returns jsonb
language sql stable security invoker set search_path='' as $$
  select coalesce(jsonb_agg(t order by t.paid_on desc nulls last,t.title,t.id),'[]')
  from (
    select distinct on (id) id,revision,title,category,paid_on,amount,freight,note,voided
    from public.finance_investments order by id,revision desc
  ) t
$$;
revoke all on function public.finance_investment_ledger() from public,anon,authenticated;
grant execute on function public.finance_investment_ledger() to service_role;
