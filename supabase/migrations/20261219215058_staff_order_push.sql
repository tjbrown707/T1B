-- Only staff-authorized functions can manage device credentials and deliver alerts.
create table public.order_push_devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique check (length(endpoint) between 12 and 2048),
  keys jsonb not null check (jsonb_typeof(keys) = 'object'),
  created_at timestamptz not null default now()
);
create index order_push_devices_user_idx on public.order_push_devices(user_id);
create table public.order_push_queue (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  device_id uuid not null references public.order_push_devices(id) on delete cascade,
  created_at timestamptz not null default now(),
  due_at timestamptz not null default now(),
  attempts integer not null default 0,
  lease uuid,
  unique (order_id,device_id)
);
create index order_push_queue_device_idx on public.order_push_queue(device_id);
create index order_push_queue_due_idx on public.order_push_queue(due_at);
alter table public.order_push_devices enable row level security;
alter table public.order_push_queue enable row level security;
revoke all on public.order_push_devices, public.order_push_queue from public, anon, authenticated;
grant select, insert, update, delete on public.order_push_devices, public.order_push_queue to service_role;

-- Only real inserts enqueue work. Transaction rollbacks remove it automatically.
create function public.enqueue_order_push() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  insert into public.order_push_queue(order_id, device_id)
    select new.id, d.id from public.order_push_devices d for key share;
  return new;
end;
$$;
revoke all on function public.enqueue_order_push() from public, anon, authenticated;
grant execute on function public.enqueue_order_push() to service_role;
create trigger order_push_created after insert on public.orders
  for each row execute function public.enqueue_order_push();

-- Claim under a short lease. The immediate checkout dispatch and the scheduled
-- recovery job can race safely. Finished deliveries are removed by lease.
create function public.claim_order_push(p_order_id uuid default null)
returns table (id uuid, lease uuid, attempts integer, device_id uuid, user_id uuid, endpoint text, keys jsonb)
language plpgsql security invoker set search_path = '' as $$
begin
  if p_order_id is null then
    delete from public.order_push_queue q where q.due_at <= now()
      and (q.created_at < now() - interval '1 hour' or q.attempts >= 6);
  end if;
  return query
  with due as (
    select q.id from public.order_push_queue q
    where (p_order_id is null or q.order_id=p_order_id)
      and q.due_at <= now() and q.attempts < 6 and q.created_at >= now() - interval '1 hour'
    order by q.due_at, q.id limit 10 for update skip locked
  ), claimed as (
    update public.order_push_queue q set attempts=q.attempts+1, lease=gen_random_uuid(),
      due_at=now()+interval '2 minutes'
    from due where q.id=due.id
    returning q.id, q.lease, q.attempts, q.device_id
  )
  select c.id,c.lease,c.attempts,d.id,d.user_id,d.endpoint,d.keys
  from claimed c join public.order_push_devices d on d.id=c.device_id;
end;
$$;
revoke all on function public.claim_order_push(uuid) from public, anon, authenticated;
grant execute on function public.claim_order_push(uuid) to service_role;
