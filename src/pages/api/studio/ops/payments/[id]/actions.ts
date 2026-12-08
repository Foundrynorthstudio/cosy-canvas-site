import type { APIRoute } from 'astro';
import { opsFailure, opsJson, readJsonBody } from '../../../../../../lib/ops-api';
import { runPaymentAction } from '../../../../../../lib/ops-stripe';

export const POST: APIRoute = async ({ params, request, url }) => {
  try {
    const data = await readJsonBody(request);
    const message = await runPaymentAction(params.id || '', String(data.action || ''), data, url.origin);
    return opsJson({ message });
  } catch (error) {
    const stripeMessage = (error as { type?: string; message?: string })?.type?.startsWith('Stripe')
      ? (error as Error).message
      : '';
    if (stripeMessage) return opsJson({ error: `Stripe: ${stripeMessage}` }, 502);
    return opsFailure(error);
  }
};
