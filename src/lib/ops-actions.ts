import { getGuestProfile, newCommsEntry, upsertGuestProfile } from './guest-store';
import { addDays, formatDate, formatGbp, jobFinancials, todayIso } from './ops-metrics';
import { blankAllocation, blankPayment, blankSiteVisit, blankTask } from './ops-schema';
import { getOpsStore, logJobActivity, mutateOps, nextInvoiceNo, OpsError } from './ops-store';
import { JOB_STAGES, JOB_TYPES, labelFor, type JobStage, type OpsJob, type OpsStore, type RateSize } from './ops-types';

export interface ActionResult {
  message: string;
  redirect?: string;
}

function findJob(store: OpsStore, id: string): OpsJob {
  const job = store.jobs.find((entry) => entry.id === id);
  if (!job) throw new OpsError('Job not found.', 404);
  return job;
}

function payerFor(store: OpsStore, job: OpsJob) {
  const client = store.clients.find((entry) => entry.id === job.clientId);
  return { payer: client?.organisation || client?.name || '', payerEmail: client?.email || '' };
}

/** Spawn one task per matching checklist template, skipping templates already used on this job. */
export function spawnTasks(store: OpsStore, job: OpsJob): number {
  const existing = new Set(store.tasks.filter((task) => task.jobId === job.id).map((task) => task.templateId));
  const today = todayIso();
  const templates = store.checklistTemplates
    .filter((template) => template.usedFor.includes(job.type) && !existing.has(template.id))
    .sort((a, b) => a.order - b.order);
  for (const template of templates) {
    store.tasks.push(
      blankTask({
        jobId: job.id,
        templateId: template.id,
        title: template.title,
        owner: template.owner,
        type: template.type,
        weeksBeforeArrival: template.weeksBeforeArrival,
        baseDueDate: template.weeksBeforeArrival == null ? addDays(today, template.daysAfterSpawn || 0) : '',
        emailTemplateId: template.emailTemplateId,
        notes: template.howTo,
      }),
    );
  }
  return templates.length;
}

const SIZE_ITEM_FLEET: Record<RateSize, string> = { '4m': 'tents4', '5m': 'tents5', '6m': 'tents6' };

export async function runJobAction(jobId: string, action: string, actor: string): Promise<ActionResult> {
  if (action === 'crm-handoff') return crmHandoff(jobId, actor);

  return mutateOps((store) => {
    const job = findJob(store, jobId);

    if (action.startsWith('stage:')) {
      const stage = action.slice(6) as JobStage;
      const meta = JOB_STAGES.find((entry) => entry.id === stage);
      if (!meta) throw new OpsError('Unknown stage.');
      job.stage = stage;
      if (stage === 'confirmed' && !job.agreementSigned) job.agreementSigned = true;
      job.updatedAt = new Date().toISOString();
      logJobActivity(store, job.id, `Stage → ${meta.label}${actor ? ` (${actor})` : ''}`);
      return { message: `Moved to ${meta.label}` };
    }

    if (action === 'create-deposit' || action === 'create-balance') {
      const fin = jobFinancials(store, job);
      const opsQuote = fin.quoteTotal - fin.linkedGuestRevenue;
      if (opsQuote <= 0) throw new OpsError('Build the quote first so there is something to invoice.');
      const isDeposit = action === 'create-deposit';
      const depositsRaised = store.payments
        .filter((payment) => payment.jobId === job.id && payment.type === 'deposit')
        .reduce((sum, payment) => sum + payment.amount, 0);
      const amount = Math.round((isDeposit ? fin.depositAmount : opsQuote - depositsRaised) * 100) / 100;
      if (amount <= 0) throw new OpsError(isDeposit ? 'Deposit is 0%. Set a deposit % on the job.' : 'Nothing left to bill.');
      const today = todayIso();
      const payment = blankPayment({
        jobId: job.id,
        type: isDeposit ? 'deposit' : 'balance',
        amount,
        invoiceNo: nextInvoiceNo(store),
        invoiceDate: today,
        dueDate: isDeposit ? addDays(today, 14) : fin.balanceDueDate || addDays(today, 30),
        ...payerFor(store, job),
      });
      store.payments.push(payment);
      logJobActivity(store, job.id, `Raised ${payment.invoiceNo} ${isDeposit ? 'deposit' : 'balance'} ${formatGbp(amount)}`);
      return { message: `${payment.invoiceNo} created for ${formatGbp(amount)}` };
    }

    if (action === 'create-site-visit') {
      const visit = blankSiteVisit({ title: `${job.title} site visit`, jobId: job.id, status: 'to_book' });
      store.siteVisits.push(visit);
      logJobActivity(store, job.id, 'Site visit created');
      return { message: 'Site visit created', redirect: `/studio/ops/site-visits/${encodeURIComponent(visit.id)}` };
    }

    if (action === 'spawn-tasks') {
      const count = spawnTasks(store, job);
      if (!count) {
        const any = store.checklistTemplates.some((template) => template.usedFor.includes(job.type));
        throw new OpsError(
          any
            ? 'Every checklist step for this job type is already on the job.'
            : `No checklist steps are set up for ${labelFor(JOB_TYPES, job.type).toLowerCase()} jobs. Tick the type on the steps under Templates.`,
        );
      }
      logJobActivity(store, job.id, `Spawned ${count} checklist task${count === 1 ? '' : 's'}`);
      return { message: `Added ${count} task${count === 1 ? '' : 's'}` };
    }

    if (action === 'allocate-from-quote') {
      const fin = jobFinancials(store, job);
      let added = 0;
      for (const size of ['4m', '5m', '6m'] as RateSize[]) {
        const qty = fin.tentsBySize[size];
        const item = store.inventory.find((entry) => entry.fleetKey === SIZE_ITEM_FLEET[size]);
        if (!qty || !item) continue;
        if (store.allocations.some((allocation) => allocation.jobId === job.id && allocation.itemId === item.id)) continue;
        store.allocations.push(blankAllocation({ jobId: job.id, itemId: item.id, qty }));
        added += 1;
      }
      if (!added) throw new OpsError('No quoted tents to allocate, or they are already allocated.');
      logJobActivity(store, job.id, `Allocated tents from quote`);
      return { message: `Allocated ${added} tent line${added === 1 ? '' : 's'}` };
    }

    throw new OpsError('Unknown action.');
  });
}

/** Write a job summary into the guest CRM through its own API, then stamp the job. */
async function crmHandoff(jobId: string, actor: string): Promise<ActionResult> {
  const store = await getOpsStore();
  const job = findJob(store, jobId);
  const client = store.clients.find((entry) => entry.id === job.clientId);
  if (!client?.email) throw new OpsError('Add an email to the client first.');
  const fin = jobFinancials(store, job);

  const summary = [
    `${labelFor(JOB_TYPES, job.type)}: ${job.title}`,
    `Dates: ${formatDate(job.arrivalDate)} to ${formatDate(job.departureDate)}`,
    job.venue ? `Venue: ${job.venue}` : '',
    `Tents: ${fin.tents}${fin.tentsAreEstimate ? ' (estimate)' : ''}`,
    `Total: ${formatGbp(fin.quoteTotal)} · paid ${formatGbp(fin.paidToDate)}`,
    job.notes ? `Notes: ${job.notes.slice(0, 600)}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const profile = await getGuestProfile(client.email);
  const stamp = new Date().toISOString();
  await upsertGuestProfile(client.email, {
    preferredName: profile.preferredName || client.name,
    tags: [...profile.tags, 'ops-client', labelFor(JOB_TYPES, job.type).toLowerCase()],
    relationshipNotes: [profile.relationshipNotes, `[Ops ${stamp.slice(0, 10)}] ${job.title}, ${formatGbp(fin.quoteTotal)}.`]
      .filter(Boolean)
      .join('\n'),
    comms: [
      newCommsEntry({ subject: `Job closed: ${job.title}`, body: summary, channel: 'note', createdBy: actor || 'Cosy Ops' }),
      ...profile.comms,
    ],
  });

  await mutateOps((fresh) => {
    const target = findJob(fresh, jobId);
    target.crmHandoffAt = stamp;
    logJobActivity(fresh, jobId, `Summary sent to guest CRM (${client.email})`);
  });
  return { message: 'Added to the guest CRM', redirect: `/studio/guests/${encodeURIComponent(client.email.toLowerCase())}` };
}
