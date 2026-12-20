import { useState } from "react";
import { expenseCategories, periodExpenses } from "./data/finance.js";

const dateFormat = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const day = date => dateFormat.format(new Date(date));

export function Expenses({ data, period, totals, edit, busy, money }) {
  const { charges, previous, breakdown } = periodExpenses(data, period);
  const schedules = data.expenseItems.filter(i => i.monthly || i.next_due || i.voided);
  const start = data.asOf.startsWith(period) ? data.asOf : period.length === 4 ? period + "-01-01" : period + "-01";
  function open(item) {
    edit({ type: "expense", id: item?.id ?? crypto.randomUUID(), entry: item ?? { starts_on: start } });
  }
  return <>
    <section className="fin-breakdown fin-expenses">
      <div>
        <div className="fin-top">
          <h2>Operating expenses</h2>
          <button className="fin-add" disabled={busy} onClick={() => open()}>Add expense</button>
        </div>
        <strong>{money(totals.expenses)}</strong>
        <dl>
          {breakdown.map(([category,cents]) => <div key={category}><dt>{category}</dt><dd>{money(cents)}</dd></div>)}
        </dl>
        {!breakdown.length && <p>No costs recorded for this period.</p>}
      </div>
      <div>
        <h2>Est. net profit</h2>
        <strong>{money(totals.net)}</strong>
        <p>After inventory sold, recorded postage and operating expenses. Leave out inventory, freight and postage already counted in Performance.</p>
        <p>Monthly bills count automatically on their due dates through {day(data.asOf)} Arizona time. No payments are sent.</p>
      </div>
    </section>
    {schedules.length > 0 && <details className="fin-history">
      <summary>Recurring, upcoming and excluded · All dates ({schedules.length})</summary>
      <div className="fin-lots">
        {schedules.map(item => <article key={item.id}>
          <div><strong>{item.title}</strong><span>{item.category} · {item.voided ? "Excluded" : item.next_due ? "Next " + day(item.next_due) : "Ended"}</span></div>
          <div><strong>{money(Math.round(item.amount * 100))}</strong><span>{item.monthly ? "Monthly" : "One time"}</span></div>
          <button disabled={busy} onClick={() => open(item)}>Edit</button>
        </article>)}
      </div>
    </details>}
    <section className="fin-history">
      <h2>Expense history</h2>
      {!charges.length && !previous.length && <p>Add a one-time expense or a monthly bill to get started.</p>}
      <div className="fin-lots fin-charges">
        {charges.map(c => <article key={c.id + c.due}>
          <div>
            <strong>{c.item.title}</strong>
            <span>{day(c.due)} · {c.item.category}{c.item.monthly && " · Monthly"}</span>
          </div>
          <div><strong>{money(c.cents)}</strong>{c.adjusted && <span>{c.cents ? "Adjusted" : "Skipped"}</span>}</div>
          <div className="fin-actions">
            {c.item.monthly && <button disabled={busy} onClick={() => edit({ type: "charge", id: c.id, entry: c })}>This month</button>}
            <button disabled={busy} onClick={() => open(c.item)}>{c.item.monthly ? "Edit series" : "Edit"}</button>
          </div>
          {c.item.note && <p>{c.item.note}</p>}
        </article>)}
        {previous.map(m => <article key={m.month}>
          <div>Previous monthly total · {m.month}</div>
          <div>{money(Math.round(m.previous_expenses * 100))}</div>
          <button disabled={busy} onClick={() => edit({ type: "previous_expenses", id: m.month, title: m.month, entry: { ...m, expenses: m.previous_expenses } })}>Edit</button>
          {m.note && <p>{m.note}</p>}
        </article>)}
      </div>
    </section>
  </>;
}

export function ExpenseEditor({ editor, status, save, close }) {
  const { type, id, entry } = editor;
  const single = type === "charge";
  const [monthly, setMonthly] = useState(Boolean(entry.monthly));
  const [start, setStart] = useState(entry.starts_on);
  const [amount, setAmount] = useState(String(entry.amount ?? ""));
  const title = single ? entry.item.title : !entry.revision ? "Add expense" : entry.monthly ? "Edit series" : "Edit expense";
  function submit(e) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const common = { type, id, revision: entry.revision ?? 0, value: amount };
    if (single) {
      save({ ...common, itemRevision: entry.item.revision, date: entry.due, note: "",
        value: e.nativeEvent.submitter?.name === "reset" ? "" : amount });
    } else {
      save({ ...common, title: form.get("title"), category: form.get("category"), date: start,
        monthly, end: form.get("end") || "", note: form.get("note"), voided: form.has("voided") });
    }
  }
  return <form onSubmit={submit}>
    <h2 id="finance-editor-title">{title}</h2>
    {single ? <p>Change only the bill for {day(entry.due)}. Enter 0 to skip it.</p> : <>
      <label>Expense name<input name="title" required maxLength={90} defaultValue={entry.title} placeholder="e.g. Website hosting" /></label>
      <label>Category<select name="category" required defaultValue={entry.category || ""}>
        <option value="" disabled>Choose a category</option>
        {expenseCategories.map(c => <option key={c}>{c}</option>)}
      </select></label>
    </>}
    <label>Amount ($)<input required inputMode="decimal" pattern="[0-9]{1,9}([.][0-9]{1,2})?" value={amount} onChange={e => setAmount(e.target.value)} /></label>
    {!single && <>
      {!entry.monthly && <label className="fin-check"><input type="checkbox" checked={monthly} onChange={e => setMonthly(e.target.checked)} />Repeat monthly</label>}
      {entry.monthly && <p>Changes apply to past and future bills. Individual adjustments stay in place. Set an end date to stop future bills.</p>}
      <label>{monthly ? "First bill date" : "Expense date"}<input required type="date" min="2000-01-01" max="2099-12-31" value={start} onChange={e => setStart(e.target.value)} /></label>
      {monthly && <label>End date (inclusive, optional)<input type="date" name="end" min={start} max="2099-12-31" defaultValue={entry.ends_on || ""} /></label>}
      <label>Notes (optional)<textarea name="note" rows={2} maxLength={300} defaultValue={entry.note} /></label>
      {entry.revision > 0 && <label className="fin-check"><input type="checkbox" name="voided" defaultChecked={entry.voided} />{entry.monthly ? "Exclude entire series from totals" : "Exclude from totals"}</label>}
    </>}
    {status.error && <p role="alert">{status.error}</p>}
    <div className="fin-actions">
      <button type="button" disabled={status.busy} onClick={close}>Cancel</button>
      <button type="submit" disabled={status.busy}>{status.busy ? "Saving…" : single ? "Save month" : "Save expense"}</button>
      {single && entry.adjusted && <button type="submit" name="reset" formNoValidate disabled={status.busy}>Restore bill</button>}
    </div>
  </form>;
}
