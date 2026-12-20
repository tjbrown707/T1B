begin;
create or replace function auth.uid() returns uuid language sql as
  'select ''11111111-1111-4111-8111-111111111111''::uuid';
grant usage on schema auth to authenticated;
insert into auth.users(id) values (auth.uid()),('22222222-2222-4222-8222-222222222222');
insert into public.profiles(id,full_name,phone,address,city,state,zip)
  select id,'Local Test','555-555-5555','Test address','Old city','AZ','85001' from auth.users;
set local role service_role;
do $$
declare
  o public.orders;
begin
  for i in 1..8 loop
    o := public.create_order_transaction(jsonb_build_object(
      'order_number','T1B-261219-97771'||i,'items','[{"id":"bpc157-5","qty":1}]'::jsonb,
      'user_id',case i when 5 then '22222222-2222-4222-8222-222222222222' when 6 then null else '11111111-1111-4111-8111-111111111111' end,
      'items_text','Test item','subtotal',100,'total',100,'shipping',0,'discount_amount',0,
      'payment_method','zelle','customer_name','Local Test','customer_email','local@example.com',
      'customer_phone','5555555555','ship_address',case when i=4 then 'Alternate' else 'Test address' end,
      'ship_city','Old city','ship_state','AZ','ship_zip','85001'),null);
    if i=1 then
      o := public.confirm_order_payment(o.id,'AWAITING_PAYMENT','SHIP','Zelle',100,'11111111-1111-4111-8111-111111111111');
      update public.orders set status='PROCESSING',fulfillment_status='PACKED' where id=o.id;
      insert into public.order_shipments(order_id,status,provider_shipment_id,rate_quotes,quoted_at,purchase_started_at,error_message)
        values(o.id,'ERROR','old','[{"id":"old"}]',now(),now(),'Address rejected');
    elsif i=3 then
      insert into public.order_shipments(order_id,status,purchase_token) values(o.id,'PURCHASING',gen_random_uuid());
    elsif i=7 then
      insert into public.order_shipments(order_id,status,label_url) values(o.id,'LABEL_PURCHASED','https://example.com/label');
    elsif i=8 then
      o := public.confirm_order_payment(o.id,'AWAITING_PAYMENT','SHIP','Zelle',100,'11111111-1111-4111-8111-111111111111');
      update public.orders set status='DELIVERED',fulfillment_status='DELIVERED',payment_status='PAID' where id=o.id;
    end if;
  end loop;
end $$;
set local role authenticated;
update public.profiles set city='New city';
update public.profiles set full_name='Test Updated',phone='5555556666',zip='85002';
do $$
begin
  begin
    update public.profiles set city='';
    raise exception 'empty city accepted';
  exception when raise_exception then
    if sqlerrm <> 'incomplete_order_contact' then raise; end if;
  end;
end $$;
reset role;
do $$
declare
  o public.orders;
begin
  assert (select count(*)=2 from public.orders where ship_city='New city' and ship_zip='85002'
    and customer_name='Test Updated' and customer_phone='5555556666' and checkout_contact->>'ship_city'='Old city');
  assert (select count(*)=6 from public.orders where ship_city='Old city' and ship_zip='85001');
  assert (select count(*)=1 from public.profiles where city='Old city');
  assert (select count(*)=5 from public.order_events where event_type='CUSTOMER_PROFILE_SYNCED');
  select * into strict o from public.orders where order_number='T1B-261219-977711';
  assert (o.total=100 and o.fulfillment_status='PACKED' and o.profile_synced_at is not null);
  assert (select status='DRAFT' and rate_quotes='[]' and quoted_at is null and provider_shipment_id is null
    from public.order_shipments where order_id=o.id);
  begin
    update public.order_shipments set quoted_at=now() where order_id=o.id;
    raise exception 'stale quote accepted';
  exception when raise_exception then
    if sqlerrm <> 'stale_shipping_quote' then raise; end if;
  end;
  update public.order_shipments set quoted_at=now(),quoted_profile_synced_at=o.profile_synced_at where order_id=o.id;
  begin
    update public.order_shipments set status='DRAFT',quoted_at=now() where status='PURCHASING';
    raise exception 'purchase lock cleared';
  exception when raise_exception then
    if sqlerrm <> 'shipment_already_locked' then raise; end if;
  end;
end $$;
rollback;
