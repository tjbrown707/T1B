begin;
insert into auth.users(id) values ('11111111-1111-4111-8111-111111111111');
set local role service_role;
do $$
declare
  o public.orders;
  l uuid;
  second_lot uuid;
  m jsonb;
  actor uuid := '11111111-1111-4111-8111-111111111111';
begin
  assert not has_function_privilege('authenticated','public.finance_snapshot()','execute');
  assert not has_function_privilege('authenticated','public.finance_investment_ledger()','execute');
  assert not has_table_privilege('anon','public.finance_investments','select');
  insert into public.finance_investments(id,revision,title,category,amount,freight)
    values(actor,1,'First test','Inventory',120,10),(actor,2,'Corrected','Inventory',100,8);
  assert jsonb_array_length(public.finance_investment_ledger())=1;
  assert (public.finance_investment_ledger()->0->>'amount')::numeric=100;
  assert public.finance_snapshot()->'months'='[]'::jsonb;
  assert not has_function_privilege('anon','public.finance_snapshot()','execute');
  assert not has_table_privilege('authenticated','public.finance_lot_costs','select');
  assert not has_table_privilege('anon','public.finance_expenses','insert');
  o := public.create_order_transaction(jsonb_build_object(
    'order_number','T1B-261219-988881','items','[{"id":"bpc157-5","qty":2}]'::jsonb,
    'items_text','Test','subtotal',100,'total',100,'shipping',0,'discount_amount',0,
    'payment_method','zelle','customer_name','Test','customer_email','local@example.com',
    'customer_phone','5555555555','ship_address','Test','ship_city','Phoenix','ship_state','AZ','ship_zip','85001'),null);
  assert public.finance_snapshot()->'months'='[]'::jsonb;
  o := public.confirm_order_payment(o.id,'AWAITING_PAYMENT','SHIP','Zelle',68.55,actor);
  update public.orders set payment_confirmed_at='2027-01-01 02:15Z' where id=o.id;
  select lot_id into strict l from public.inventory_reservations where order_id=o.id and state='COMMITTED';
  m := public.finance_snapshot()->'months'->0;
  assert m->>'month'='2026-12' and (m->>'revenue')::numeric=68.55 and m->>'missing'='1';
  insert into public.finance_lot_costs(lot_id,revision,cost,estimated) values(l,1,2.55555,true);
  insert into public.finance_expenses(period,revision,amount) values('2026-12-01',1,10),('2027-01-01',1,5);
  insert into public.order_shipments(order_id,status,is_test,postage_amount,currency)
    values(o.id,'LABEL_PURCHASED',true,6.75,'USD');
  m := public.finance_snapshot()->'months'->0;
  assert (m->>'cost')::numeric=5.11 and m->>'estimated'='1' and m->>'postage' is null;
  assert m->>'missing_postage'='1' and (m->>'expenses')::numeric=10;
  update public.order_shipments set is_test=false where order_id=o.id;
  insert into public.finance_lot_costs(lot_id,revision,cost) values(l,2,3.5);
  m := public.finance_snapshot()->'months'->0;
  assert (m->>'cost')::numeric=7 and (m->>'postage')::numeric=6.75 and m->>'missing'='0';
  assert (public.finance_snapshot()->'months'->1->>'expenses')::numeric=5;
  second_lot := (public.receive_inventory_lot('bpc157-5','TEST-PRICE',null,10,null,'Shelf',actor)).id;
  update public.inventory_reservations set quantity=1 where order_id=o.id;
  insert into public.inventory_reservations(order_id,product_id,lot_id,quantity,state,committed_at)
    values(o.id,'bpc157-5',second_lot,1,'COMMITTED',now());
  insert into public.finance_lot_costs(lot_id,revision,cost) values(second_lot,1,8);
  m := public.finance_snapshot()->'months'->0;
  assert (m->>'cost')::numeric=11.5 and (m->>'postage')::numeric=6.75;
  assert (m->>'revenue')::numeric=68.55 and m->>'orders'='1' and m->>'units'='2';
  begin
    insert into public.finance_lot_costs(lot_id,revision,cost) values(l,2,0);
    raise exception 'duplicate revision allowed';
  exception when unique_violation then null;
  end;
end $$;
rollback;
