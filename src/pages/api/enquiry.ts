import type { APIRoute } from 'astro';
import { z } from 'zod';
import { addEnquiry, ENQUIRY_TYPE_LABELS, ENQUIRY_TYPES, type EnquiryType } from '../../lib/enquiry-store';
import { adminInbox, sendHtmlEmail } from '../../lib/email';
import { clientIp, PUBLIC_FORM_LIMITER, publicRateLimitOk } from '../../lib/public-rate-limit';
import { json } from '../../lib/api/errors';

/** Public "Not sure? Ask us" form. Creates a Studio enquiry and emails Trystan (reply goes to the customer). */
const enquirySchema = z.strictObject({
  name: z.string().trim().min(2, 'Please add your name.').max(80),
  email: z.string().trim().toLowerCase().email('Please check your email address.').max(200),
  phone: z.string().trim().max(30).regex(/^[0-9+()\s-]*$/, 'Please check your phone number.').optional().default(''),
  type: z.enum(ENQUIRY_TYPES),
  message: z.string().trim().min(10, 'Tell us a little about what you have in mind.').max(1500),
  page: z.string().trim().max(200).optional().default(''),
  // Honeypot: real visitors leave this empty.
  website: z.string().max(500).optional().default(''),
});

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] || char);
}

export const POST: APIRoute = async ({ request }) => {
  if (!(await publicRateLimitOk(PUBLIC_FORM_LIMITER, `enquiry:${clientIp(request)}`))) {
    return json({ error: { code: 'rate_limited', message: 'Too many messages. Please try again in a few minutes.' } }, 429);
  }

  const parsed = enquirySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return json({ error: { code: 'invalid_request', message: parsed.error.issues[0]?.message || 'Please check the form.' } }, 400);
  }
  const { website: _honeypot, ...input } = parsed.data;
  if (_honeypot) return json({ ok: true });

  const enquiry = await addEnquiry({ ...input, type: input.type as EnquiryType });
  const label = ENQUIRY_TYPE_LABELS[enquiry.type];

  // Notify Trystan. Public enquiries are real customers, so this is intended (unlike Claude API changes).
  const rows: [string, string][] = [
    ['Name', enquiry.name],
    ['Email', enquiry.email],
    ['Phone', enquiry.phone || '—'],
    ['Interested in', label],
    ['Page', enquiry.page || '—'],
  ];
  const html = `<!DOCTYPE html><html><body style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;color:#111;">
    <h2 style="margin:0 0 12px;">New enquiry from the website</h2>
    <table cellpadding="6" style="border-collapse:collapse;font-size:14px;">
      ${rows.map(([k, v]) => `<tr><td style="color:#666;vertical-align:top;">${escapeHtml(k)}</td><td>${escapeHtml(v)}</td></tr>`).join('')}
    </table>
    <p style="margin:16px 0 4px;color:#666;font-size:12px;text-transform:uppercase;">Message</p>
    <p style="white-space:pre-wrap;font-size:14px;margin:0;">${escapeHtml(enquiry.message)}</p>
    <p style="margin-top:20px;font-size:13px;color:#666;">Reply to this email to answer ${escapeHtml(enquiry.name)} directly. It is also in Studio → Leads.</p>
  </body></html>`;

  try {
    await sendHtmlEmail({
      to: adminInbox(),
      replyTo: enquiry.email,
      subject: `Website enquiry: ${label} from ${enquiry.name}`,
      html,
    });
  } catch (error) {
    // The enquiry is already saved in Studio, so a failed alert should not lose it.
    console.error('[enquiry] admin alert failed', error);
  }

  return json({ ok: true, id: enquiry.id }, 201);
};
