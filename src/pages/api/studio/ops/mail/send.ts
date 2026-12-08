import type { APIRoute } from 'astro';
import { COSY_HELLO_EMAIL, sendHtmlEmail } from '../../../../../lib/email';
import { parseStudioSession, STUDIO_COOKIE } from '../../../../../lib/journal-auth';
import { opsFailure, opsJson, readJsonBody } from '../../../../../lib/ops-api';
import { opsEmailHtml } from '../../../../../lib/ops-mail';
import { getOpsStore, logJobActivity, mutateOps, OpsError } from '../../../../../lib/ops-store';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const POST: APIRoute = async ({ request, cookies }) => {
  try {
    const data = await readJsonBody(request);
    const to = String(data.to || '').trim();
    const subject = String(data.subject || '').trim().slice(0, 300);
    const body = String(data.body || '').trim().slice(0, 20000);
    const jobId = String(data.jobId || '');
    const taskId = String(data.taskId || '');
    if (!EMAIL.test(to)) throw new OpsError('Enter a valid email address.');
    if (!subject || !body) throw new OpsError('Subject and message are both needed.');
    const unfilled = [...`${subject}\n${body}`.matchAll(/\[([^\[\]]{1,40})\]/g)].map((hit) => `[${hit[1]}]`);
    if (unfilled.length) throw new OpsError(`Fill in ${[...new Set(unfilled)].join(', ')} first.`);

    const store = await getOpsStore();
    if (jobId && !store.jobs.some((job) => job.id === jobId)) throw new OpsError('That job no longer exists.');

    const result = await sendHtmlEmail({ to, subject, html: opsEmailHtml(body), bcc: COSY_HELLO_EMAIL });
    if (!result.success) throw new OpsError(`Email failed: ${result.error || 'unknown error'}`, 502);

    const actor = parseStudioSession(cookies.get(STUDIO_COOKIE)?.value)?.name || '';
    if (jobId) {
      await mutateOps((fresh) => {
        logJobActivity(fresh, jobId, `Emailed "${subject}" to ${to}${actor ? ` (${actor})` : ''}${result.mocked ? ' [mock send]' : ''}`);
        const task = taskId ? fresh.tasks.find((entry) => entry.id === taskId) : undefined;
        if (task && task.status !== 'done') {
          task.status = 'done';
          task.completedAt = new Date().toISOString();
          task.updatedAt = task.completedAt;
        }
      });
    }
    return opsJson({ message: result.mocked ? 'Email logged (no Resend key, so not really sent)' : `Sent to ${to}` });
  } catch (error) {
    return opsFailure(error);
  }
};
