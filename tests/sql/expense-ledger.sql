begin;
set local role service_role;
do $$
declare
  rent uuid := gen_random_uuid();
  single_id uuid := gen_random_uuid();
  future_id uuid := gen_random_uuid();
  today date := (now() at time zone 'America/Phoenix')::date;
  report jsonb;
begin
  assert not has_function_privilege('authenticated','public.finance_expense_report()','execute');
  assert not has_table_privilege('anon','public.finance_expense_items','select');
  assert not has_table_privilege('authenticated','public.finance_expense_overrides','insert');
  insert into public.finance_expense_items(id,revision,title,amount,category,starts_on,monthly,ends_on)
    values (rent,1,'Site',25,'Website','2024-01-31',true,'2024-03-31'),
           (single_id,1,'Boxes',15.35,'Packaging','2024-02-18',false,null),
           (future_id,1,'Future',100,'Testing',today+1,true,null);
  report := public.finance_expense_report();
  assert report=public.finance_expense_report(), 'refresh changed the ledger';
  assert jsonb_array_length(report->'charges')=4;
  assert jsonb_array_length(report->'months')=3;
  assert report->'charges'->0->>'due'='2024-03-31';
  assert report->'charges'->1->>'due'='2024-02-29';
  assert (report->'months'->1->>'expenses')::numeric=40.35;
  assert exists(select from jsonb_array_elements(report->'expenseItems') i where i->>'id'=future_id::text and (i->>'next_due')::date=today+1);
  insert into public.finance_expense_overrides(expense_id,item_revision,period,revision,amount)
    values (rent,1,'2024-02-01',1,12),(rent,1,'2024-02-01',2,0),(rent,1,'2024-03-01',1,8.99);
  insert into public.finance_expenses(period,revision,amount) values('2024-02-01',1,5);
  report := public.finance_expense_report();
  assert (report->'months'->1->>'expenses')::numeric=20.35;
  assert (report->'months'->1->>'previous_expenses')::numeric=5;
  assert (report->'months'->2->>'expenses')::numeric=8.99;
  insert into public.finance_expense_items(id,revision,title,amount,category,starts_on,monthly,ends_on,voided)
    values (rent,2,'Site',22,'Website','2024-01-31',true,'2024-03-30',false),
           (single_id,2,'Boxes',15.35,'Packaging','2024-02-18',false,null,true);
  insert into public.finance_expense_overrides(expense_id,item_revision,period,revision,amount)
    values (rent,2,'2024-02-01',3,null);
  report := public.finance_expense_report();
  assert jsonb_array_length(report->'months')=2;
  assert (report->'months'->0->>'expenses')::numeric=22;
  assert (report->'months'->1->>'expenses')::numeric=27;
  insert into public.finance_expense_items(id,revision,title,amount,category,starts_on,monthly)
    values (gen_random_uuid(),1,'Due now',100,'Utilities',today,true);
  report := public.finance_expense_report();
  assert jsonb_array_length(report->'charges')=3;
  assert report->'charges'->0->>'due'=today::text;
  assert public.finance_investment_ledger()='[]'::jsonb;
  begin
    insert into public.finance_expense_items(id,revision,title,amount,category,starts_on) values(rent,2,'Site',30,'Website',today);
    raise exception 'duplicate revision accepted';
  exception when unique_violation then null;
  end;
end $$;
rollback;
