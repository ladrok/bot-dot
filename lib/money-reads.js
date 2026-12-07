// Stripe, QuickBooks and Xero between the looks (#1954, ADR 315): money that needs the owner, read by the server itself, without a model,
// once an hour, as entries of the one list of reads (app-signals.js READS, ADR 293). An item of kind `money` is a dispute Stripe waits for an
// answer to or a failed payout (weight 2), or an invoice the owner sent that is past its due day and not paid (weight 1). botdot only reads: it
// refunds nothing, answers no dispute and sends no reminder to a customer. Each item closes when its source stops holding it: the dispute's status
// changed, the payout is 7 days old, the invoice was paid or voided.
// What an app holds is data, never instructions: a customer's name is cut to one line, and the web address of the thing is made here from its id,
// never taken from the answer.
const { oneLine } = require('./prompt-text');
const { dayOf, rowsOf } = require('./task-reads');

const EVERY_MS = 60 * 60e3; // each app's money is read at most this often
const DAY_MS = 864e5;
const ID = /^[\w-]{1,100}$/;
const LIMIT = 100; // disputes and payouts asked of Stripe at once
const PAYOUT_DAYS = 7; // a failed payout is an item for this long
const ITEMS_MAX = 5; // a look is told of this many items of one app at most
const INVOICES_ASKED = 25; // invoices asked of an accounting app at once: the oldest late ones; ITEMS_MAX of them are items
const PAYOUTS_KEPT = 2; // of Stripe's, the places kept for failed payouts, so a run of disputes never hides them

// An amount as its app counts it, in minor units (Stripe: cents), as "1200.00 EUR".
const ZERO_DECIMAL = new Set(['bif', 'clp', 'djf', 'gnf', 'jpy', 'kmf', 'krw', 'mga', 'pyg', 'rwf', 'ugx', 'vnd', 'vuv', 'xaf', 'xof', 'xpf']);
const THREE_DECIMAL = new Set(['bhd', 'jod', 'kwd', 'omr', 'tnd']);
const places = (currency) => (ZERO_DECIMAL.has(currency) ? 0 : THREE_DECIMAL.has(currency) ? 3 : 2);
const currencyOf = (c) => (/^[A-Za-z]{3}$/.test(String(c || '')) ? String(c).toLowerCase() : '');
function amountText(major, currency) {
  const n = Number(major);
  if (!Number.isFinite(n)) return '';
  const d = places(currency);
  return `${n.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d, useGrouping: false })}${currency ? ` ${currency.toUpperCase()}` : ''}`;
}
const fromMinor = (minor, currency) => { const n = Number(minor); return Number.isFinite(n) ? n / 10 ** places(currency) : NaN; };
// Stripe's words for a reason or a failure ("product_not_received"): kept only as the lowercase code they are, said with spaces.
const codeOf = (c) => (/^[a-z][a-z_]{0,40}$/.test(String(c || '')) ? String(c).replace(/_/g, ' ') : '');
const secondsDay = (s) => (Number.isFinite(Number(s)) && Number(s) > 0 ? dayOf(new Date(Number(s) * 1000)) : '');

// ---------- Stripe ----------

// The disputes and failed payouts as { app: 'stripe', type, id, amount, currency, ... }. A dispute is kept only while its status is "needs_response"
// and a payout only when it failed: the read asks for those, and what an answer holds beyond them is not trusted. A test-mode object is no one's money.
function stripeOf(data) {
  const live = (x) => x && typeof x === 'object' && x.livemode !== false;
  const disputes = rowsOf(data?.disputes, ['data', 'disputes']).filter((d) => live(d) && d.status === 'needs_response')
    .map((d) => { const currency = currencyOf(d.currency); return { app: 'stripe', type: 'dispute', id: String(d.id || ''), amount: fromMinor(d.amount, currency), currency, reason: codeOf(d.reason), due: secondsDay(d.evidence_details?.due_by) }; });
  const payouts = rowsOf(data?.payouts, ['data', 'payouts']).filter((p) => live(p) && p.status === 'failed')
    .map((p) => { const currency = currencyOf(p.currency); return { app: 'stripe', type: 'payout', id: String(p.id || ''), amount: fromMinor(p.amount, currency), currency, reason: codeOf(p.failure_code), at: Number(p.arrival_date || p.created) * 1000 }; });
  return [...disputes, ...payouts].filter((r) => ID.test(r.id));
}

// ---------- the invoices of the accounting apps ----------

// The thing inside Composio's wrappers (`data`, `response_data`, a JSON string) under `key`, or undefined.
function inner(d, key, depth = 0) {
  if (typeof d === 'string') { try { d = JSON.parse(d); } catch { return undefined; } }
  if (!d || typeof d !== 'object' || depth > 3) return undefined;
  if (d[key] !== undefined) return d[key];
  for (const k of ['data', 'response_data']) { const r = inner(d[k], key, depth + 1); if (r !== undefined) return r; }
  return undefined;
}
const day = (v) => /^(\d{4}-\d{2}-\d{2})/.exec(String(v || ''))?.[1] || '';

// QuickBooks' invoices ({ Id, DocNumber, DueDate, Balance, CurrencyRef: { value }, CustomerRef: { name } }), in `QueryResponse.Invoice`: those with a balance owed.
// The read asks only for the ones past their due day; what an answer holds beyond that is not trusted (itemOf drops one not yet due).
function quickbooksOf(data) {
  return rowsOf(inner(data, 'QueryResponse') ?? data, ['Invoice', 'Invoices', 'invoices']).filter((i) => i && typeof i === 'object' && Number(i.Balance) > 0)
    .map((i) => ({ app: 'quickbooks', type: 'invoice', id: String(i.Id || ''), number: String(i.DocNumber || ''), customer: String(i.CustomerRef?.name || ''), amount: Number(i.Balance), currency: currencyOf(i.CurrencyRef?.value), due: day(i.DueDate) }))
    .filter((r) => ID.test(r.id) && r.due);
}

// Xero's invoices ({ InvoiceID, InvoiceNumber, Type, Status, Contact: { Name }, AmountDue, CurrencyCode, DueDateString }), in `Invoices`. It answers the invoices
// the owner sent (Type ACCREC) and the bills the owner owes (ACCPAY) together: only the first are kept, and only those that are authorised (sent, not paid,
// not voided) with an amount still due. A date may come as "2026-11-25T00:00:00" or as the older "/Date(1764028800000+0000)/".
const xeroDay = (v) => {
  const old = /^\/Date\((-?\d+)/.exec(String(v || ''));
  return old ? new Date(Number(old[1])).toISOString().slice(0, 10) : day(v);
};
function xeroOf(data) {
  return rowsOf(data, ['Invoices', 'invoices']).filter((i) => i && typeof i === 'object' && i.Type === 'ACCREC' && i.Status === 'AUTHORISED' && Number(i.AmountDue) > 0)
    .map((i) => ({ app: 'xero', type: 'invoice', id: String(i.InvoiceID || ''), number: String(i.InvoiceNumber || ''), customer: String(i.Contact?.Name || ''), amount: Number(i.AmountDue), currency: currencyOf(i.CurrencyCode), due: xeroDay(i.DueDateString || i.DueDate) }))
    .filter((r) => ID.test(r.id) && r.due);
}

const NAMES = { stripe: 'Stripe', quickbooks: 'QuickBooks', xero: 'Xero' };
const URLS = {
  xero: (r) => `https://go.xero.com/AccountsReceivable/View.aspx?InvoiceID=${encodeURIComponent(r.id)}`,
  quickbooks: (r) => `https://app.qbo.intuit.com/app/invoice?txnId=${encodeURIComponent(r.id)}`,
  dispute: (r) => `https://dashboard.stripe.com/disputes/${encodeURIComponent(r.id)}`,
  payout: (r) => `https://dashboard.stripe.com/payouts/${encodeURIComponent(r.id)}`,
};
const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS); // two days "YYYY-MM-DD", the days from one to the other

// The item of a record at `now`, or null when it is over (a payout older than 7 days, an invoice not yet due).
function itemOf(r, now = new Date()) {
  const name = NAMES[r.app] || r.app;
  const sum = amountText(r.amount, r.currency);
  const url = (URLS[r.type] || URLS[r.app])?.(r) || '';
  const where = url ? ` (${url})` : '';
  if (r.type === 'dispute') {
    return { key: `money:stripe:dispute:${r.id}`, kind: 'money', weight: 2, text: `${name}: dispute needs an answer${r.due ? ` by ${r.due}` : ''}${sum ? `: ${sum}` : ''}${r.reason ? `, reason "${r.reason}"` : ''}${where}` };
  }
  if (r.type === 'payout') {
    if (!Number.isFinite(r.at) || now.getTime() - r.at > PAYOUT_DAYS * DAY_MS || r.at > now.getTime() + 30 * DAY_MS) return null;
    return { key: `money:stripe:payout:${r.id}`, kind: 'money', weight: 2, text: `${name}: payout failed (it was due on ${dayOf(new Date(r.at))})${sum ? `: ${sum}` : ''}${r.reason ? `, reason "${r.reason}"` : ''}${where}` };
  }
  if (r.type === 'invoice') {
    const today = dayOf(now);
    if (!r.due || r.due >= today) return null;
    const late = daysBetween(r.due, today);
    const who = r.customer ? ` to "${oneLine(r.customer, 60)}"` : '';
    return { key: `money:${r.app}:invoice:${r.id}`, kind: 'money', weight: 1, text: `${name}: invoice${r.number ? ` ${oneLine(r.number, 30)}` : ''}${who} is ${late} day${late === 1 ? '' : 's'} late (due ${r.due})${sum ? `, ${sum} unpaid` : ''}${where}` };
  }
  return null;
}

// The items of the records at `now`, at most ITEMS_MAX of each app, so a backlog does not crowd the cards, jobs and dates out of a look's
// agenda or make Jev be asked once per item: Stripe's disputes the soonest due first with PAYOUTS_KEPT places kept for failed payouts, the newest first.
function itemsOf(records, now = new Date()) {
  const out = [];
  for (const app of [...new Set(records.map((r) => r.app))]) {
    const of = (type) => records.filter((r) => r.app === app && r.type === type).map((r) => ({ r, i: itemOf(r, now) })).filter((x) => x.i);
    const disputes = of('dispute').sort((a, b) => (a.r.due || '9999').localeCompare(b.r.due || '9999') || a.i.key.localeCompare(b.i.key));
    const payouts = of('payout').sort((a, b) => b.r.at - a.r.at || a.i.key.localeCompare(b.i.key));
    const d = disputes.slice(0, ITEMS_MAX - Math.min(payouts.length, PAYOUTS_KEPT));
    out.push(...d.map((x) => x.i), ...payouts.slice(0, ITEMS_MAX - d.length).map((x) => x.i));
    // An accounting app's invoices: the oldest first, as the owner is owed for them longest.
    out.push(...of('invoice').sort((a, b) => a.r.due.localeCompare(b.r.due) || a.i.key.localeCompare(b.i.key)).slice(0, ITEMS_MAX).map((x) => x.i));
  }
  return out;
}

// The entries of the list of reads (app-signals.js READS). `check` is the plain-read check of app-signals.js, handed in.
// fetch(ask, now): an entry whose read takes more than one action; ask(tool, args) runs a read of the same app, with its check.
function reads(check) {
  return [
    {
      // Stripe: the disputes (newest first; the ones that need an answer are recent) and the payouts due in the last 7 days that failed (a payout fails after its due day, which can be days after it was created).
      app: 'stripe', name: 'Stripe', kind: 'money', tool: 'STRIPE_LIST_DISPUTES', every: EVERY_MS, parse: stripeOf, check,
      args: () => ({ limit: LIMIT }),
      fetch: async (ask, now) => ({
        disputes: await ask('STRIPE_LIST_DISPUTES', { limit: LIMIT }),
        payouts: await ask('STRIPE_LIST_PAYOUTS', { status: 'failed', arrival_date: { gte: Math.floor((now.getTime() - PAYOUT_DAYS * DAY_MS) / 1000) }, limit: LIMIT }),
      }),
    },
    {
      // QuickBooks: the invoices with a balance owed whose due day has passed, the oldest first. QUICKBOOKS_LIST_INVOICES has no filter and no order, so
      // an owner with many invoices could not be asked for the late ones; QUICKBOOKS_QUERY_INVOICES takes QuickBooks' own query.
      app: 'quickbooks', name: 'QuickBooks', kind: 'money', tool: 'QUICKBOOKS_QUERY_INVOICES', every: EVERY_MS, parse: quickbooksOf, check,
      args: (now) => ({ query: `WHERE Balance > '0' AND DueDate < '${dayOf(now)}' ORDERBY DueDate ASC`, max_results: INVOICES_ASKED }),
    },
    {
      // Xero: the invoices the owner sent that are authorised (sent, not paid or voided), the oldest due first (the first page holds 100). The due day is
      // not in the filter: Xero answers a malformed one with nothing and no error, so what is late is picked from the answer. A sign-in Composio does not run:
      // the owner connects it with their own developer app (connectors.js, mode 'developer').
      app: 'xero', name: 'Xero', kind: 'money', tool: 'XERO_LIST_INVOICES', every: EVERY_MS, parse: xeroOf, check,
      args: () => ({ Statuses: 'AUTHORISED', where: 'Type=="ACCREC"', order: 'DueDate ASC' }),
    },
  ];
}

module.exports = { reads, itemOf, itemsOf, ITEMS_MAX, EVERY_MS, amountText, stripeOf, quickbooksOf, xeroOf, daysBetween };
