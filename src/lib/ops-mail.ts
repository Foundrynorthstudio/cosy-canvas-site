import { formatDate, jobFinancials } from './ops-metrics';
import type { OpsEmailTemplate, OpsJob, OpsPayment, OpsStore } from './ops-types';

export interface MergeContext {
  job: OpsJob;
  payment?: OpsPayment;
}

export interface MergedEmail {
  to: string;
  subject: string;
  body: string;
  unfilled: string[];
}

/** Money without the £ sign: templates write "£[amount]". */
function amount(value: number): string {
  return (Number(value) || 0).toLocaleString('en-GB', {
    minimumFractionDigits: Number.isInteger(value) ? 0 : 2,
    maximumFractionDigits: 2,
  });
}

function firstName(name: string): string {
  return name.trim().split(/\s+|&|\band\b/i)[0] || name;
}

function dateRange(job: OpsJob): string {
  if (!job.arrivalDate) return '';
  if (!job.departureDate || job.departureDate === job.arrivalDate) return formatDate(job.arrivalDate);
  return `${formatDate(job.arrivalDate, false)} to ${formatDate(job.departureDate)}`;
}

export function mergeFields(store: OpsStore, { job, payment }: MergeContext): Record<string, string> {
  const client = store.clients.find((entry) => entry.id === job.clientId);
  const fin = jobFinancials(store, job);
  const jobPayments = store.payments.filter((entry) => entry.jobId === job.id);
  const unpaid = jobPayments.filter((entry) => !entry.paidDate && entry.type !== 'refund');
  const focus = payment ?? unpaid.sort((a, b) => (a.dueDate || '9999').localeCompare(b.dueDate || '9999'))[0];
  const deposit = jobPayments.find((entry) => entry.type === 'deposit');
  const balance = jobPayments.find((entry) => entry.type === 'balance');
  const visit = store.siteVisits
    .filter((entry) => entry.jobId === job.id)
    .sort((a, b) => (b.visitDate || '').localeCompare(a.visitDate || ''))[0];
  const sizes = (['4m', '5m', '6m'] as const)
    .filter((size) => fin.tentsBySize[size] > 0)
    .map((size) => `${fin.tentsBySize[size]} × ${size}`);

  const fields: Record<string, string> = {
    'first name': client ? firstName(client.name) : '',
    'first names': client?.name || '',
    // Job titles start with "YYYY-MM " for sorting; clients shouldn't see that prefix.
    'event name': job.title.replace(/^\d{4}-\d{2}\s+/, ''),
    'date(s)': dateRange(job),
    venue: job.venue,
    'deposit amount': deposit ? amount(deposit.amount) : fin.depositAmount ? amount(fin.depositAmount) : '',
    'deposit percent': job.depositPct ? String(job.depositPct) : '',
    'invoice number': focus?.invoiceNo || '',
    amount: focus ? amount(focus.amount) : '',
    'due date': focus?.dueDate ? formatDate(focus.dueDate) : '',
    link: focus?.hostedInvoiceUrl || focus?.checkoutUrl || '',
    'visit date': visit?.visitDate ? formatDate(visit.visitDate) : '',
    'agreed on site': visit?.agreedOnSite || '',
    'guest page link': job.weddingSite?.externalUrl || '',
    'bookings close': job.weddingSite?.bookingsClose ? formatDate(job.weddingSite.bookingsClose) : '',
    tents: fin.tents ? `${fin.tents}${sizes.length > 1 ? ` (${sizes.join(', ')})` : ''}` : '',
    'balance amount': balance ? amount(balance.amount) : fin.balanceAmount ? amount(fin.balanceAmount) : '',
    'balance due date': balance?.dueDate ? formatDate(balance.dueDate) : fin.balanceDueDate ? formatDate(fin.balanceDueDate) : '',
    'setup date': job.setupDate ? formatDate(job.setupDate) : '',
    'arrival date': job.arrivalDate ? formatDate(job.arrivalDate) : '',
    'departure date': job.departureDate ? formatDate(job.departureDate) : '',
  };
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value));
}

/** Keep `[Events: …]` or `[Weddings: …]` blocks for the matching job type and drop the others. */
function applyConditionalBlocks(text: string, isWedding: boolean): string {
  let out = '';
  let index = 0;
  const pattern = /\[(Events|Weddings):\s?/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) {
    let depth = 1;
    let cursor = match.index + match[0].length;
    while (cursor < text.length && depth > 0) {
      if (text[cursor] === '[') depth += 1;
      else if (text[cursor] === ']') depth -= 1;
      cursor += 1;
    }
    const inner = text.slice(match.index + match[0].length, cursor - 1);
    const keep = (match[1] === 'Weddings') === isWedding;
    out += text.slice(index, match.index) + (keep ? inner : '');
    index = cursor;
    pattern.lastIndex = cursor;
  }
  out += text.slice(index);
  return out.replace(/\n{3,}/g, '\n\n').trim();
}

function fill(text: string, fields: Record<string, string>): string {
  return text.replace(/\[([^\[\]:]{1,40})\]/g, (whole, key: string) => fields[key.trim().toLowerCase()] ?? whole);
}

export function mergeTemplate(store: OpsStore, template: OpsEmailTemplate, context: MergeContext): MergedEmail {
  const fields = mergeFields(store, context);
  const isWedding = context.job.type === 'wedding';
  const subject = fill(template.subject, fields);
  const body = applyConditionalBlocks(fill(template.body, fields), isWedding);
  const unfilled = [...new Set([...`${subject}\n${body}`.matchAll(/\[([^\[\]]{1,40})\]/g)].map((hit) => hit[1]))];
  const client = store.clients.find((entry) => entry.id === context.job.clientId);
  return { to: context.payment?.payerEmail || client?.email || '', subject, body, unfilled };
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function linkify(escaped: string): string {
  return escaped.replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)]/g, (url) => `<a href="${url}" style="color:#7D6E23">${url}</a>`);
}

/** Plain text (blank-line paragraphs, "- " bullets) to the branded email shell. */
export function opsEmailHtml(text: string): string {
  const blocks = text
    .trim()
    .split(/\n{2,}/)
    .map((block) => {
      const lines = block.split('\n');
      if (lines.every((line) => /^\s*[-•]\s+/.test(line))) {
        return `<ul style="margin:0 0 16px;padding-left:20px">${lines
          .map((line) => `<li style="margin:0 0 6px">${linkify(escapeHtml(line.replace(/^\s*[-•]\s+/, '')))}</li>`)
          .join('')}</ul>`;
      }
      return `<p style="margin:0 0 16px">${lines.map((line) => linkify(escapeHtml(line))).join('<br>')}</p>`;
    })
    .join('');
  return `<!DOCTYPE html><html><head><meta charset="utf-8"></head>
<body style="margin:0;padding:24px;background:#F4F1EA;font-family:Helvetica,Arial,sans-serif;color:#111111">
  <div style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #E7E1D4">
    <div style="background:#111111;padding:18px 28px">
      <span style="color:#F7BA1E;font-weight:800;letter-spacing:0.12em;text-transform:uppercase;font-size:12px">The Cosy Canvas Co.</span>
    </div>
    <div style="padding:28px;font-size:15px;line-height:1.6">${blocks}</div>
  </div>
</body></html>`;
}
