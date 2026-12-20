-- Keep checkout retries tied to the original request, even after a customer
-- corrects an open order. Do not rewrite receipts, historical shipments or labels.
alter table public.orders
  add column checkout_contact jsonb,
  add column profile_synced_at timestamptz;
alter table public.order_shipments add column quoted_profile_synced_at timestamptz;

create schema if not exists private;

-- Only the profile owner can edit these fields through RLS. The trigger needs
-- elevated access to update that same user's orders, never direct client writes.
create function private.sync_customer_orders() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  o public.orders;
  s public.order_shipments;
  change_name boolean;
  change_phone boolean;
  change_address boolean;
  synced timestamptz;
begin
  if new.id is distinct from old.id then return new; end if;

  for o in select * from public.orders
    where user_id=new.id and status in ('AWAITING PAYMENT','CONFIRMED','PAID','PROCESSING')
      and payment_status in ('AWAITING_PAYMENT','PAID')
      and fulfillment_status in ('ON_HOLD','READY_TO_PICK','PICKED','PACKED')
      and (dealer_sale is null or dealer_sale->>'delivery'='SHIP_TO_DEALER')
    order by id for update
  loop
    -- A checkout override belongs to this order. Treat the whole destination
    -- as one unit so moving never splices part of an address into another.
    change_address := o.fulfillment_method='SHIP'
      and (new.address,new.city,new.state,new.zip) is distinct from (old.address,old.city,old.state,old.zip)
      and lower(trim(o.ship_address))=lower(trim(old.address))
      and lower(trim(o.ship_city))=lower(trim(old.city))
      and lower(trim(o.ship_state))=lower(trim(old.state))
      and lower(trim(o.ship_zip))=lower(trim(old.zip));
    change_name := new.full_name is distinct from old.full_name
      and lower(trim(o.customer_name))=lower(trim(old.full_name));
    change_phone := new.phone is distinct from old.phone
      and regexp_replace(o.customer_phone,'[^0-9]','','g')=regexp_replace(old.phone,'[^0-9]','','g');
    if not coalesce(change_address or change_name or change_phone,false) then continue; end if;

    select * into s from public.order_shipments where order_id=o.id for update;
    if found and (s.status not in ('DRAFT','ERROR') or s.purchase_token is not null
      or s.provider_transaction_id is not null or s.tracking_number is not null
      or s.label_url is not null or s.label_purchased_at is not null) then continue; end if;

    if (change_address and (coalesce(length(trim(new.address)),0) not between 1 and 200
      or coalesce(length(trim(new.city)),0) not between 1 and 100
      or coalesce(length(trim(new.state)),0) not between 1 and 100
      or coalesce(length(trim(new.zip)),0) not between 1 and 20
      or concat(new.address,new.city,new.state,new.zip) ~ '[[:cntrl:]]'))
      or (change_name and (coalesce(length(trim(new.full_name)),0) not between 1 and 120 or new.full_name ~ '[[:cntrl:]]'))
      or (change_phone and (coalesce(length(trim(new.phone)),0) not between 1 and 40 or new.phone ~ '[[:cntrl:]]'))
    then raise exception 'incomplete_order_contact'; end if;

    synced := clock_timestamp();
    update public.orders set
      checkout_contact=coalesce(o.checkout_contact,jsonb_build_object(
        'customer_name',o.customer_name,'customer_phone',o.customer_phone,
        'ship_address',o.ship_address,'ship_city',o.ship_city,'ship_state',o.ship_state,'ship_zip',o.ship_zip)),
      customer_name=case when change_name then trim(new.full_name) else o.customer_name end,
      customer_phone=case when change_phone then trim(new.phone) else o.customer_phone end,
      ship_address=case when change_address then trim(new.address) else o.ship_address end,
      ship_city=case when change_address then trim(new.city) else o.ship_city end,
      ship_state=case when change_address then trim(new.state) else o.ship_state end,
      ship_zip=case when change_address then trim(new.zip) else o.ship_zip end,
      profile_synced_at=synced,updated_at=synced
    where id=o.id;

    if s.id is not null then
      update public.order_shipments set status='DRAFT',rate_quotes='[]',quoted_at=null,
        quoted_profile_synced_at=null,provider_shipment_id=null,selected_rate_id=null,
        purchase_started_at=null,error_message=null,updated_at=synced where id=s.id;
    end if;
    insert into public.order_events(order_id,event_type,actor_user_id,details)
      values(o.id,'CUSTOMER_PROFILE_SYNCED',auth.uid(),jsonb_build_object(
        'address',change_address,'name',change_name,'phone',change_phone,'rates_cleared',s.id is not null));
  end loop;
  return new;
end $$;
revoke all on function private.sync_customer_orders() from public,anon,authenticated;
create trigger sync_customer_orders after update of full_name,phone,address,city,state,zip
  on public.profiles for each row execute function private.sync_customer_orders();

-- A response from Shippo can arrive after a profile edit or a purchase.
-- The quote upsert locks the order before taking the shipment row lock.
create function private.guard_shipping_quote() returns trigger
language plpgsql set search_path = '' as $$
declare
  current_sync timestamptz;
begin
  if tg_op='UPDATE' and (old.status not in ('DRAFT','ERROR') or old.purchase_token is not null
    or old.provider_transaction_id is not null or old.label_url is not null
    or old.label_purchased_at is not null or old.tracking_number is not null)
  then raise exception 'shipment_already_locked'; end if;
  select profile_synced_at into current_sync from public.orders where id=new.order_id for update;
  if current_sync is distinct from new.quoted_profile_synced_at
    then raise exception 'stale_shipping_quote'; end if;
  return new;
end $$;
revoke all on function private.guard_shipping_quote() from public,anon,authenticated;
create trigger guard_shipping_quote before insert or update on public.order_shipments
  for each row when (new.status='DRAFT' and new.quoted_at is not null)
  execute function private.guard_shipping_quote();
