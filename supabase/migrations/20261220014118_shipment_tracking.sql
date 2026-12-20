-- Only live, purchased Shippo labels for paid shipping orders are eligible.
alter table public.order_shipments
  add column carrier_status text check (carrier_status in ('UNKNOWN','PRE_TRANSIT','TRANSIT','FAILURE','RETURNED','DELIVERED')),
  add column carrier_event_at timestamptz,
  add column tracking_checked_at timestamptz,
  add column tracking_next_check_at timestamptz;

create index order_shipments_due_tracking on public.order_shipments (tracking_next_check_at nulls first, label_purchased_at)
  where is_test = false and status in ('LABEL_PURCHASED', 'IN_TRANSIT');

-- Reserve a bounded batch. Errors and interrupted runs retry after the lease.
create function public.claim_shipment_tracking()
returns table(order_id uuid, transaction_id text, tracking_number text, carrier text, purchased_at timestamptz, lease timestamptz)
language sql security invoker set search_path = '' as $$
  with due as (
    select s.id from public.order_shipments s join public.orders o on o.id=s.order_id
    where s.is_test=false and s.provider='shippo' and s.status in ('LABEL_PURCHASED','IN_TRANSIT')
      and s.provider_transaction_id ~ '^[A-Za-z0-9]{20,64}$'
      and nullif(trim(s.tracking_number),'') is not null and s.label_purchased_at is not null
      and (s.tracking_next_check_at is null or s.tracking_next_check_at <= now())
      and o.fulfillment_method='SHIP' and o.payment_status='PAID'
      and o.fulfillment_status in ('LABEL_CREATED','SHIPPED') and o.status in ('PROCESSING','SHIPPED')
    order by s.tracking_next_check_at nulls first, s.label_purchased_at, s.id
    limit 20 for update of s skip locked
  )
  update public.order_shipments s
    set tracking_next_check_at = now() + case when s.label_purchased_at < now()-interval '60 days'
      then interval '6 hours' else interval '15 minutes' end
  from due where s.id=due.id
  returning s.order_id,s.provider_transaction_id,s.tracking_number,s.carrier,s.label_purchased_at,s.tracking_next_check_at;
$$;

-- Apply a verified provider observation and the corresponding order transition
-- atomically. Do not change payment, inventory, notifications or print state.
create function public.record_shipment_tracking(p_order_id uuid, p_transaction_id text, p_tracking_number text,
  p_lease timestamptz, p_status text, p_event_at timestamptz)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  o public.orders;
  s public.order_shipments;
  next_stage text;
begin
  if p_status is null or p_status not in ('UNKNOWN','PRE_TRANSIT','TRANSIT','FAILURE','RETURNED','DELIVERED') then
    raise exception 'invalid_carrier_status';
  end if;
  select * into o from public.orders where id=p_order_id and payment_status='PAID'
    and fulfillment_method='SHIP' and fulfillment_status in ('LABEL_CREATED','SHIPPED')
    and status in ('PROCESSING','SHIPPED') for update;
  if not found then return false; end if;
  select * into s from public.order_shipments where order_id=p_order_id and provider='shippo'
    and is_test=false and status in ('LABEL_PURCHASED','IN_TRANSIT')
    and provider_transaction_id=p_transaction_id and tracking_number=p_tracking_number
    and tracking_next_check_at=p_lease for update;
  if not found then return false; end if;
  if p_event_at < s.label_purchased_at or p_event_at < s.carrier_event_at or p_event_at > now()+interval '10 minutes'
     or (p_status in ('UNKNOWN','PRE_TRANSIT') and (s.status='IN_TRANSIT' or s.carrier_status in ('RETURNED','FAILURE')))
     or (p_status='UNKNOWN' and s.carrier_status='PRE_TRANSIT') then
    return false;
  end if;

  next_stage := case p_status when 'DELIVERED' then 'DELIVERED' when 'TRANSIT' then 'SHIPPED'
    else o.fulfillment_status end;
  update public.order_shipments set
    status = case next_stage when 'DELIVERED' then 'DELIVERED' when 'SHIPPED' then 'IN_TRANSIT' else status end,
    carrier_status=p_status,
    carrier_event_at=case when carrier_status=p_status then coalesce(p_event_at,carrier_event_at) else p_event_at end,
    tracking_checked_at=now(),
    tracking_next_check_at=case
      when p_status='DELIVERED' then null
      when s.label_purchased_at < now()-interval '60 days' or p_status='RETURNED' then now()+interval '1 day'
      else now()+interval '30 minutes' end,
    updated_at=case when carrier_status is distinct from p_status then now() else updated_at end
    where id=s.id;
  if next_stage<>o.fulfillment_status then
    update public.orders set status=next_stage, fulfillment_status=next_stage, updated_at=now() where id=o.id;
  end if;
  if s.carrier_status is distinct from p_status then
    insert into public.order_events(order_id,event_type,details)
      values (o.id,'SHIPMENT_TRACKING_UPDATED',jsonb_build_object('from',s.carrier_status,'to',p_status,'carrier_event_at',p_event_at));
  end if;
  return true;
end;
$$;

revoke all on function public.claim_shipment_tracking(), public.record_shipment_tracking(uuid,text,text,timestamptz,text,timestamptz)
  from public,anon,authenticated;
grant execute on function public.claim_shipment_tracking(), public.record_shipment_tracking(uuid,text,text,timestamptz,text,timestamptz)
  to service_role;
