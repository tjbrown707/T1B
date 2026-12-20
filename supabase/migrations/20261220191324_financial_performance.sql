-- Costs stay separate from customer-visible orders and inventory APIs.
-- Append-only revisions preserve the original basis and reject stale edits.
create table public.finance_lot_costs (
  lot_id uuid references public.inventory_lots(id) on delete restrict not null,
  revision integer not null check (revision > 0),
  cost numeric(13,6) not null check (cost between 0 and 999999.999999),
  estimated boolean not null default false,
  note text not null default '' check (length(note)<=300),
  entered_at timestamptz not null default now(),
  entered_by uuid references auth.users(id) on delete set null,
  primary key (lot_id,revision)
);
create table public.finance_expenses (
  period date not null check (extract(day from period)=1),
  revision integer not null check (revision > 0),
  amount numeric(12,2) not null check (amount between 0 and 999999999.99),
  note text not null default '' check (length(note)<=300),
  entered_at timestamptz not null default now(),
  entered_by uuid references auth.users(id) on delete set null,
  primary key (period,revision)
);
create index finance_lot_costs_actor on public.finance_lot_costs(entered_by);
create index finance_expenses_actor on public.finance_expenses(entered_by);
alter table public.finance_lot_costs enable row level security;
alter table public.finance_expenses enable row level security;
revoke all on public.finance_lot_costs, public.finance_expenses from public,anon,authenticated,service_role;
grant select,insert on public.finance_lot_costs, public.finance_expenses to service_role;

-- One snapshot avoids REST row caps and inconsistent reads during fulfillment.
-- Group by payment month, never order total or shipment date. Count each
-- payment and postage charge once, even when a product spans several lots.
create function public.finance_snapshot() returns jsonb
language sql stable security invoker set search_path='' as $$
with costs as (
  select distinct on (lot_id) * from public.finance_lot_costs order by lot_id,revision desc
), expenses as (
  select distinct on (period) * from public.finance_expenses order by period,revision desc
), paid as (
  select o.id,o.items,o.inventory_accounting_mode,
    date_trunc('month',coalesce(o.payment_confirmed_at,o.created_at) at time zone 'America/Phoenix')::date period,
    o.payment_amount_received collected, o.payment_confirmed_at is null fallback_date,
    o.fulfillment_method='SHIP' shipping,
    case when o.fulfillment_method='SHIP' and s.is_test=false and s.currency='USD'
      and s.status in ('LABEL_PURCHASED','IN_TRANSIT','DELIVERED') then s.postage_amount end postage
  from public.orders o left join public.order_shipments s on s.order_id=o.id
  where o.payment_status='PAID' and o.status not in ('CANCELLED','REFUNDED')
), demand as (
  select p.id, i->>'id' product, sum((i->>'qty')::int) qty
  from paid p cross join lateral jsonb_array_elements(p.items) i group by 1,2
), assigned as (
  select r.order_id, r.product_id, sum(r.quantity) qty,
    sum(r.quantity*c.cost) cost, bool_or(c.cost is null) missing, bool_or(c.estimated) estimated
  from public.inventory_reservations r join paid p on p.id=r.order_id
  left join costs c on c.lot_id=r.lot_id
  where r.state='COMMITTED' group by 1,2
), earliest as (
  select distinct on (l.product_id) l.product_id,c.cost
  from public.inventory_lots l left join costs c on c.lot_id=l.id
  order by l.product_id,l.received_at,l.created_at,l.id
), lines as (
  select d.id,d.qty,
    case when a.qty=d.qty and not a.missing then a.cost
      when a.qty is null and p.inventory_accounting_mode='PRECOUNTED_LEGACY' then d.qty*e.cost end cost,
    coalesce(a.estimated,false) or (a.qty is null and p.inventory_accounting_mode='PRECOUNTED_LEGACY') estimated,
    a.qty is null and p.inventory_accounting_mode='PRECOUNTED_LEGACY' fallback_lot
  from demand d join paid p on p.id=d.id
  left join assigned a on a.order_id=d.id and a.product_id=d.product
  left join earliest e on e.product_id=d.product
), per_order as (
  select id,sum(qty) units,sum(cost) cost,bool_or(cost is null) missing,
    bool_or(estimated) estimated,bool_or(fallback_lot) fallback_lot
  from lines group by id
), sales as (
  select p.period,count(*) orders,sum(p.collected) revenue,sum(x.units) units,
    round(sum(x.cost),2) cost,sum(p.postage) postage,
    count(*) filter (where x.missing is not false) missing,
    count(*) filter (where p.collected is null) missing_payment,
    count(*) filter (where x.estimated) estimated,
    count(*) filter (where x.fallback_lot) fallback_lot,
    count(*) filter (where p.fallback_date) fallback_date,
    count(*) filter (where p.shipping and p.postage is null) missing_postage
  from paid p left join per_order x on x.id=p.id group by p.period
), months as (
  select to_char(coalesce(s.period,e.period),'YYYY-MM') as month,s.orders,s.revenue,s.units,s.cost,
    s.postage,s.missing,s.missing_payment,s.estimated,s.fallback_lot,s.fallback_date,s.missing_postage,
    e.amount expenses,e.note,e.revision
  from sales s full join expenses e on e.period=s.period
), lots as (
  select l.id,l.product_id,l.lot_number,l.received_at,p.product_name,p.dose,
    c.cost,c.estimated,c.note,c.revision
  from public.inventory_lots l join public.inventory_products p using(product_id)
  left join costs c on c.lot_id=l.id
)
select jsonb_build_object(
  'months',coalesce((select jsonb_agg(m order by m.month) from months m),'[]'),
  'lots',coalesce((select jsonb_agg(l order by l.product_name,l.product_id,l.received_at) from lots l),'[]')
)
$$;
revoke all on function public.finance_snapshot() from public,anon,authenticated;
grant execute on function public.finance_snapshot() to service_role;
