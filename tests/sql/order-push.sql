-- Disposable database only. No real devices or outgoing requests.
begin;
insert into auth.users(id) values ('11111111-1111-4111-8111-111111111111');
set local role service_role;
do $$
declare
  placed public.orders;
  job record;
  first_lease uuid;
  payload jsonb := jsonb_build_object('order_number','T1B-261219-910001','allow_backorder',true,
    'items','[{"id":"bpc157-5","qty":999}]'::jsonb,'items_text','Test backorder',
    'subtotal',180,'total',180,'shipping',0,'discount_amount',0,'payment_method','zelle',
    'customer_name','Push Test','customer_email','local@example.com','customer_phone','5555555555',
    'ship_address','Test','ship_city','Phoenix','ship_state','AZ','ship_zip','85001');
begin
  assert not has_table_privilege('authenticated','public.order_push_devices','select');
  assert not has_table_privilege('anon','public.order_push_queue','insert');
  assert not has_function_privilege('authenticated','public.claim_order_push(uuid)','execute');
  insert into public.order_push_devices(user_id,endpoint,keys)
    select '11111111-1111-4111-8111-111111111111','https://web.push.apple.com/'||n,'{}'
    from generate_series(1,2) n;
  begin
    placed := public.create_order_transaction(payload,null);
    assert (select count(*)=2 from public.order_push_queue);
    raise exception 'rollback test';
  exception when raise_exception then
    if sqlerrm <> 'rollback test' then raise; end if;
  end;
  assert not exists(select 1 from public.order_push_queue);
  placed := public.create_order_transaction(payload,null);
  perform public.create_order_transaction(payload,null);
  assert (select count(*)=2 from public.order_push_queue where order_id=placed.id);
  delete from public.order_push_devices where endpoint like '%/2';
  select * into strict job from public.claim_order_push(placed.id);
  assert job.attempts=1;
  assert not exists(select 1 from public.claim_order_push());
  first_lease := job.lease;
  update public.order_push_queue set due_at=now();
  select * into strict job from public.claim_order_push();
  assert job.attempts=2 and job.lease<>first_lease;
  update public.order_push_queue set due_at=now(), attempts=6;
  assert not exists(select 1 from public.claim_order_push());
  assert not exists(select 1 from public.order_push_queue);
end;
$$;
rollback;
