-- Local disposable test data only. No label purchases, emails, or printing.
begin;
insert into auth.users(id) values ('11111111-1111-4111-8111-111111111111');
set local role service_role;
do $$
declare
  o public.orders;
  job record;
  tx text := repeat('a',32);
  event_count integer;
begin
  assert not has_function_privilege('anon','public.claim_shipment_tracking()','execute');
  assert not has_function_privilege('authenticated','public.record_shipment_tracking(uuid,text,text,timestamptz,text,timestamptz)','execute');
  o := public.create_order_transaction(jsonb_build_object(
    'order_number','T1B-261219-977701','items','[{"id":"bpc157-5","qty":1}]'::jsonb,
    'items_text','Test item','subtotal',100,'total',100,'shipping',0,'discount_amount',0,
    'payment_method','zelle','customer_name','Local Test','customer_email','local@example.com',
    'customer_phone','5555555555','ship_address','Test address','ship_city','Phoenix','ship_state','AZ','ship_zip','85001'),null);
  o := public.confirm_order_payment(o.id,'AWAITING_PAYMENT','SHIP','Zelle',100,'11111111-1111-4111-8111-111111111111');
  update public.orders set status='PROCESSING',fulfillment_status='LABEL_CREATED'
    where id=o.id;
  insert into public.order_shipments(order_id,status,provider_transaction_id,tracking_number,label_purchased_at,is_test)
    values(o.id,'LABEL_PURCHASED',tx,'123456789',now()-interval '2 days',true);
  assert not exists(select * from public.claim_shipment_tracking()),'test shipment claimed';
  update public.order_shipments set is_test=false where order_id=o.id;
  select * into strict job from public.claim_shipment_tracking();
  assert not exists(select * from public.claim_shipment_tracking()),'duplicate lease';
  assert not public.record_shipment_tracking(o.id,tx,'different',job.lease,'DELIVERED',null);
  assert not public.record_shipment_tracking(o.id,tx,job.tracking_number,job.lease,'DELIVERED',now()-interval '5 days');
  assert public.record_shipment_tracking(o.id,tx,job.tracking_number,job.lease,'PRE_TRANSIT',null);
  assert (select status='PROCESSING' from public.orders where id=o.id),'label alone marked shipped';
  assert not public.record_shipment_tracking(o.id,tx,job.tracking_number,job.lease,'DELIVERED',null),'old lease accepted';
  update public.order_shipments set tracking_next_check_at=null where order_id=o.id;
  select * into strict job from public.claim_shipment_tracking();
  assert public.record_shipment_tracking(o.id,tx,job.tracking_number,job.lease,'TRANSIT',now()-interval '1 day');
  assert (select status='SHIPPED' and fulfillment_status='SHIPPED' from public.orders where id=o.id);
  assert (select status='IN_TRANSIT' from public.order_shipments where order_id=o.id);
  update public.order_shipments set tracking_next_check_at=null where order_id=o.id;
  select * into strict job from public.claim_shipment_tracking();
  assert not public.record_shipment_tracking(o.id,tx,job.tracking_number,job.lease,'PRE_TRANSIT',null);
  assert public.record_shipment_tracking(o.id,tx,job.tracking_number,job.lease,'FAILURE',null);
  assert (select status='SHIPPED' from public.orders where id=o.id);
  update public.order_shipments set tracking_next_check_at=null where order_id=o.id;
  select * into strict job from public.claim_shipment_tracking();
  assert public.record_shipment_tracking(o.id,tx,job.tracking_number,job.lease,'DELIVERED',now()-interval '1 hour');
  assert (select status='DELIVERED' and fulfillment_status='DELIVERED' and payment_status='PAID' and total=100 from public.orders where id=o.id);
  assert (select status='DELIVERED' and carrier_event_at=now()-interval '1 hour' from public.order_shipments where order_id=o.id);
  assert not public.record_shipment_tracking(o.id,tx,job.tracking_number,job.lease,'TRANSIT',null);
  assert not exists(select 1 from public.claim_shipment_tracking());
  select count(*) into event_count from public.order_events where order_id=o.id and event_type='SHIPMENT_TRACKING_UPDATED';
  assert event_count=4;
  assert not exists(select 1 from public.order_notification_outbox where order_id=o.id);
end;
$$;
rollback;
