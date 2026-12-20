import { useEffect, useRef, useState } from "react";
import { financialTotals, yearMonths } from "./data/finance.js";
import "./finance.css";

const labels = "January February March April May June July August September October November December".split(" ");
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const unit = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 6 });
const money = cents => cents == null ? "—" : usd.format(cents / 100);
const percent = value => value == null ? "—" : value.toFixed(1) + "%";
const currentYear = () => new Intl.DateTimeFormat("en-US", { year: "numeric", timeZone: "America/Phoenix" }).format(new Date());

async function requestReport(token, change, signal) {
  const res = await fetch("/.netlify/functions/admin-finance", {
    method: change ? "POST" : "GET", cache: "no-store", signal,
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: change ? JSON.stringify(change) : undefined,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !Array.isArray(data?.months) || !Array.isArray(data?.lots)) {
    throw new Error(data?.error || "Could not load the report. Check your connection and refresh.");
  }
  return data;
}

export default function FinanceDashboard({ token }) {
  const [data, setData] = useState(null);
  const [view, setView] = useState("Performance");
  const [year, setYear] = useState(currentYear);
  const [month, setMonth] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState({ busy: true });
  const [editor, setEditor] = useState(null);
  const pending = useRef(null);
  function run(access, entry) {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    requestReport(access, entry, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      setData(result);
      if (entry) setEditor(null);
      setStatus({ message: entry ? "Saved. Report updated." : "" });
    }).catch(error => {
      if (!controller.signal.aborted) setStatus({ error: error.message });
    });
  }
  useEffect(() => {
    run(token);
    return () => pending.current?.abort();
  }, [token]);

  function refresh(entry) {
    if (status.busy) return;
    setStatus({ busy: true });
    run(token, entry);
  }
  const years = [...new Set([currentYear(), year, ...(data?.months || []).map(m => m.month.slice(0,4))])].sort().reverse();
  const months = yearMonths(data?.months || [], year);
  const selected = months.find(m => m.month === month);
  const totals = selected?.totals ?? financialTotals(months);
  const missing = data?.lots.filter(l => l.cost == null).length;
  const query = search.trim().toLowerCase();
  const matches = data?.lots.filter(l => [l.product_name,l.dose,l.product_id,l.lot_number,l.note].join(" ").toLowerCase().includes(query));
  function edit(entry) { setStatus({}); setEditor(entry); }
  return <main className="order-console fin">
    <div className="fin-top">
      <h1>Financial performance</h1>
      <button disabled={status.busy} onClick={() => refresh()}>Refresh</button>
    </div>
    <nav className="fin-nav" aria-label="Finance">
      {["Performance","Lot costs"].map(label => <button key={label} aria-pressed={view === label} onClick={() => setView(label)}>
        {label}{label === "Lot costs" && missing > 0 && " (" + missing + " missing)"}</button>)}
    </nav>
    {!editor && status.error && <p role="alert">{status.error}</p>}
    {status.busy && !editor && <p role="status">Loading financials…</p>}
    {status.message && <p role="status">{status.message}</p>}
    {data && view === "Performance" && <>
      <div className="fin-period">
        <select aria-label="Year" value={year} onChange={e => { setYear(e.target.value); setMonth(""); }}>
          {years.map(y => <option key={y}>{y}</option>)}
        </select>
        <select aria-label="Period" value={month} onChange={e => setMonth(e.target.value)}>
          <option value="">Full year</option>
          {months.map((m,i) => <option key={m.month} value={m.month}>{labels[i]}</option>)}
        </select>
        <span>{totals.orders} paid orders · {totals.units} vials</span>
      </div>
      <section className="fin-kpis" aria-label="Financial summary">
        {[
          ["Collected revenue",money(totals.revenue)],["Gross profit",money(totals.gross)],
          ["Est. net profit",money(totals.net)],["Net margin",percent(totals.margin)],
        ].map(([label,value]) => <div key={label}><h2>{label}</h2><strong>{value}</strong></div>)}
      </section>
      <div className="fin-breakdown">
        <div>
          <h2>Cost breakdown</h2>
          <dl>
            <div><dt>Inventory sold, including freight</dt><dd>{money(totals.cost)}</dd></div>
            <div><dt>Gross margin</dt><dd>{percent(totals.grossMargin)}</dd></div>
            <div><dt>Recorded postage</dt><dd>{money(totals.postage)}</dd></div>
            <div><dt>Other expenses</dt><dd>{money(totals.expenses)}</dd></div>
          </dl>
          {selected ? <><button disabled={status.busy} onClick={() => edit({ type: "expenses", id: month, title: labels[months.indexOf(selected)] + " " + year, entry: selected })}>Edit monthly expenses</button>
            {selected.note && <p>{selected.note}</p>}</> : <p>Select a month to enter additional expenses.</p>}
        </div>
        <div>
          <h2>How to read this report</h2>
          <p>Collected payments by Arizona payment date. Gross profit deducts the cost of vials sold. Estimated net profit also deducts recorded postage and any expenses you enter.</p>
          {(totals.missing > 0 || totals.missing_payment > 0) && <p className="fin-warn">Profit unavailable. Check {totals.missing} orders with incomplete lot costs or assignments and {totals.missing_payment} missing payments.</p>}
          {totals.estimated > 0 && <p>Estimated costs on {totals.estimated} {totals.estimated === 1 ? "order" : "orders"}.{totals.fallback_lot > 0 && " The earliest lot was used for " + totals.fallback_lot + " older sales."}</p>}
          {totals.fallback_date > 0 && <p>Order date used for {totals.fallback_date} {totals.fallback_date === 1 ? "missing payment date" : "missing payment dates"}.</p>}
          {totals.missing_postage > 0 && <p className="fin-warn">{totals.missing_postage} {totals.missing_postage === 1 ? "shipment has" : "shipments have"} no recorded postage. Test labels add no cost.</p>}
        </div>
      </div>
      <MonthlyTable months={months} month={month} year={year} onSelect={setMonth} />
    </>}
    {data && view === "Lot costs" && <>
      <p>Cost per vial includes supplier discounts and inbound shipping. Editing a lot updates all reports that use it, including past sales. New lots start without a cost.</p>
      <input type="search" aria-label="Search lot costs" placeholder="Product, supplier code or lot number" value={search} onChange={e => setSearch(e.target.value)} />
      <div className="fin-lots">
        {matches.map(l => <article key={l.id}>
          <div><strong>{l.product_name} {l.dose}</strong><span>{l.lot_number} · {l.received_at.slice(0,10)}</span></div>
          <div><strong>{l.cost == null ? "Missing" : unit.format(l.cost)}</strong>
            <span>{l.estimated ? "Estimated / vial" : "Per vial"}</span></div>
          <button disabled={status.busy} aria-label={"Edit cost for " + l.lot_number} onClick={() => edit({ type: "lot", id: l.id, title: l.product_name + " " + l.dose + " · " + l.lot_number, entry: l })}>Edit</button>
          {l.note && <p>{l.note}</p>}
        </article>)}
      </div>
      {!matches.length && <p>No matching lots.</p>}
    </>}
    {editor && <FinanceEditor editor={editor} status={status} save={refresh} close={() => setEditor(null)} />}
  </main>;
}

function MonthlyTable({ months, month, year, onSelect }) {
  const peak = Math.max(1,...months.map(m => m.totals.revenue || 0));
  return <section className="fin-history">
    <h2>Monthly results · {year}</h2>
    <table>
      <thead><tr><th>Month</th><th>Collected</th><th>Est. net</th><th>Margin</th></tr></thead>
      <tbody>{months.map(({ month: id, totals: t }, i) =>
        <tr key={id} className={month === id ? "chosen" : ""}>
          <th scope="row"><button aria-label={labels[i]} aria-pressed={month === id} onClick={() => { onSelect(id === month ? "" : id); window.scrollTo(0,0); }}>{labels[i].slice(0,3)}</button></th>
          <td><span className="fin-bar" style={{ width: 95 * t.revenue / peak + "%" }} />{money(t.revenue)}</td>
          <td className={t.net < 0 ? "fin-warn" : ""}>{money(t.net)}</td><td>{percent(t.margin)}</td>
        </tr>)}</tbody>
    </table>
  </section>;
}

function FinanceEditor({ editor, status, save, close }) {
  const dialog = useRef(null);
  const { type, id, title, entry } = editor;
  const lot = type === "lot";
  const [value, setValue] = useState(String((lot ? entry.cost : entry.expenses) ?? ""));
  const [estimated, setEstimated] = useState(Boolean(entry.estimated));
  const [note, setNote] = useState(entry.note || "");
  useEffect(() => {
    const el = dialog.current;
    el.showModal();
    return () => el.close();
  }, []);
  return <dialog ref={dialog} aria-labelledby="finance-editor-title" onCancel={e => { e.preventDefault(); if (!status.busy) close(); }}>
    <form onSubmit={e => { e.preventDefault(); save({ type, id, revision: entry.revision ?? 0, value, estimated, note }); }}>
      <h2 id="finance-editor-title">{title}</h2>
      <p>{lot ? "Include your share of freight and discounts. Changes apply to every sale from this lot." : "Enter the monthly total for packaging, fees, overhead and other costs. Leave out inventory and postage already counted."}</p>
      <label>{lot ? "Cost per vial ($)" : "Other expenses ($)"}
        <input required type="text" inputMode="decimal" pattern={lot ? "[0-9]{1,6}([.][0-9]{1,6})?" : "[0-9]{1,9}([.][0-9]{1,2})?"} value={value} onChange={e => setValue(e.target.value)} /></label>
      {lot && <label className="fin-check"><input type="checkbox" checked={estimated} onChange={e => setEstimated(e.target.checked)} />Estimated cost</label>}
      <label>Notes<textarea rows={3} maxLength={300} value={note} onChange={e => setNote(e.target.value)} /></label>
      {status.error && <p role="alert">{status.error}</p>}
      <div className="fin-actions">
        <button type="button" disabled={status.busy} onClick={close}>Cancel</button>
        <button type="submit" disabled={status.busy}>{status.busy ? "Saving…" : "Save changes"}</button>
      </div>
    </form>
  </dialog>;
}
