/**
 * Shared behaviour for /studio/ops pages, wired by data attributes:
 *
 * form[data-ops-save]            data-collection, data-id (omit to create) or data-endpoint (POST), data-redirect ("{id}" is replaced)
 * [data-ops-autosave]            on an input/select inside [data-ops-record data-collection data-id]; saves its own field on change
 * button[data-ops-delete]        data-collection, data-id, data-confirm, data-redirect
 * button[data-ops-action]        data-endpoint, data-payload (JSON), data-confirm, data-redirect; reloads unless the response says otherwise
 * [data-kanban-column]           data-stage; contains [data-kanban-card data-id] cards that can be dragged between columns
 * [data-ops-copy]                copies the text of the element whose id is in the attribute
 */

type Json = Record<string, unknown>;

const API = '/api/studio/ops';

function toast(message: string, tone: 'ok' | 'error' = 'ok') {
  let host = document.getElementById('ops-toast');
  if (!host) {
    host = document.createElement('div');
    host.id = 'ops-toast';
    host.className = 'fixed bottom-5 left-1/2 -translate-x-1/2 z-[60] flex flex-col items-center gap-2 pointer-events-none';
    document.body.appendChild(host);
  }
  const note = document.createElement('div');
  note.className = `ops-toast transition-opacity duration-300 pointer-events-auto rounded-full px-5 py-3 text-xs font-bold shadow-lg ${
    tone === 'ok' ? 'bg-[#111111] text-white' : 'bg-red-600 text-white'
  }`;
  note.textContent = message;
  host.appendChild(note);
  setTimeout(() => {
    note.style.opacity = '0';
    setTimeout(() => note.remove(), 300);
  }, tone === 'ok' ? 2200 : 5000);
}

async function request(method: string, url: string, body?: unknown): Promise<Json> {
  const res = await fetch(url, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let data: Json = {};
  try {
    data = await res.json();
  } catch {
    /* non-JSON error page */
  }
  if (!res.ok) throw new Error(String(data.error || `Request failed (${res.status})`));
  return data;
}

function setPath(target: Json, path: string, value: unknown) {
  const parts = path.split('.');
  let cursor = target;
  for (const part of parts.slice(0, -1)) {
    if (!cursor[part] || typeof cursor[part] !== 'object') cursor[part] = {};
    cursor = cursor[part] as Json;
  }
  cursor[parts[parts.length - 1]] = value;
}

function fieldValue(field: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement): unknown {
  if (field instanceof HTMLInputElement && field.type === 'checkbox') return field.checked;
  return field.value;
}

/** Checkboxes always send true/false; several checkboxes sharing a name send an array of checked values. */
function serializeForm(form: HTMLFormElement): Json {
  const out: Json = {};
  const fields = Array.from(form.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('[name]'));
  const groups = new Map<string, HTMLInputElement[]>();
  for (const field of fields) {
    if (field.disabled || field.closest('[data-ops-skip]')) continue;
    if (field instanceof HTMLInputElement && field.type === 'checkbox') {
      const group = groups.get(field.name) || [];
      group.push(field);
      groups.set(field.name, group);
      continue;
    }
    if (field instanceof HTMLInputElement && field.type === 'radio') {
      if (field.checked) setPath(out, field.name, field.value);
      continue;
    }
    setPath(out, field.name, fieldValue(field));
  }
  for (const [name, group] of groups) {
    if (group.length > 1 || group[0].hasAttribute('data-multi')) {
      setPath(out, name, group.filter((box) => box.checked).map((box) => box.value));
    } else {
      setPath(out, name, group[0].checked);
    }
  }
  return out;
}

function afterSuccess(el: HTMLElement, data: Json, fallbackMessage: string) {
  const redirect = (data.redirect as string) || el.dataset.redirect;
  const record = data.record as Json | undefined;
  if (data.message || fallbackMessage) toast(String(data.message || fallbackMessage));
  if (redirect) {
    const id = String(record?.id ?? el.dataset.id ?? '');
    setTimeout(() => (window.location.href = redirect.replace('{id}', encodeURIComponent(id))), 250);
    return;
  }
  if (el.hasAttribute('data-no-reload') || data.reload === false) return;
  setTimeout(() => window.location.reload(), 350);
}

function busy(button: HTMLElement | null, on: boolean) {
  if (!button) return;
  button.toggleAttribute('disabled', on);
  button.classList.toggle('opacity-60', on);
  button.classList.toggle('pointer-events-none', on);
}

document.addEventListener('submit', async (event) => {
  const form = event.target;
  if (!(form instanceof HTMLFormElement) || !form.hasAttribute('data-ops-save')) return;
  event.preventDefault();
  const { collection, id, endpoint } = form.dataset;
  if (!collection && !endpoint) return;
  const submit = form.querySelector<HTMLElement>('[type="submit"]');
  busy(submit, true);
  try {
    const body = serializeForm(form);
    const data = endpoint
      ? await request('POST', endpoint, body)
      : id
        ? await request('PUT', `${API}/${collection}/${encodeURIComponent(id)}`, body)
        : await request('POST', `${API}/${collection}`, body);
    if (form.hasAttribute('data-reset')) form.reset();
    afterSuccess(form, data, form.dataset.message || 'Saved');
  } catch (error) {
    toast((error as Error).message, 'error');
  } finally {
    busy(submit, false);
  }
});

document.addEventListener('change', async (event) => {
  const field = event.target;
  if (
    !(field instanceof HTMLInputElement || field instanceof HTMLSelectElement || field instanceof HTMLTextAreaElement) ||
    !field.hasAttribute('data-ops-autosave')
  ) {
    return;
  }
  const host = field.closest<HTMLElement>('[data-ops-record]');
  const collection = host?.dataset.collection;
  const id = host?.dataset.id;
  if (!collection || !id || !field.name) return;
  const body: Json = {};
  setPath(body, field.name, fieldValue(field));
  field.classList.add('opacity-60');
  try {
    await request('PUT', `${API}/${collection}/${encodeURIComponent(id)}`, body);
    toast('Saved');
    if (field.hasAttribute('data-reload')) setTimeout(() => window.location.reload(), 350);
  } catch (error) {
    toast((error as Error).message, 'error');
  } finally {
    field.classList.remove('opacity-60');
  }
});

document.addEventListener('click', async (event) => {
  const target = event.target as HTMLElement | null;

  const copy = target?.closest<HTMLElement>('[data-ops-copy]');
  if (copy) {
    const source = document.getElementById(copy.dataset.opsCopy || '');
    const text = source instanceof HTMLTextAreaElement || source instanceof HTMLInputElement ? source.value : source?.innerText;
    if (text) {
      await navigator.clipboard.writeText(text);
      toast('Copied');
    }
    return;
  }

  const del = target?.closest<HTMLElement>('[data-ops-delete]');
  if (del) {
    event.preventDefault();
    const { collection, id } = del.dataset;
    if (!collection || !id) return;
    if (!window.confirm(del.dataset.confirm || 'Delete this record?')) return;
    busy(del, true);
    try {
      const data = await request('DELETE', `${API}/${collection}/${encodeURIComponent(id)}`);
      afterSuccess(del, data, 'Deleted');
    } catch (error) {
      toast((error as Error).message, 'error');
      busy(del, false);
    }
    return;
  }

  const action = target?.closest<HTMLElement>('[data-ops-action]');
  if (action) {
    event.preventDefault();
    const endpoint = action.dataset.endpoint;
    if (!endpoint) return;
    if (action.dataset.confirm && !window.confirm(action.dataset.confirm)) return;
    let payload: Json = {};
    try {
      payload = action.dataset.payload ? JSON.parse(action.dataset.payload) : {};
    } catch {
      payload = {};
    }
    const formId = action.dataset.form;
    const form = formId ? document.getElementById(formId) : null;
    if (form instanceof HTMLFormElement) payload = { ...serializeForm(form), ...payload };
    busy(action, true);
    try {
      const data = await request('POST', endpoint, payload);
      if (typeof data.openUrl === 'string') window.open(data.openUrl, '_blank', 'noopener');
      afterSuccess(action, data, action.dataset.message || 'Done');
    } catch (error) {
      toast((error as Error).message, 'error');
    } finally {
      busy(action, false);
    }
  }
});

// ---------- kanban ----------

const LIVE_STAGE_SET = new Set(['enquiry', 'quote', 'agreement_sent', 'confirmed']);

function formatGbpCompact(amount: number): string {
  const rounded = Math.round(amount || 0);
  const sign = rounded < 0 ? '-' : '';
  return `${sign}£${Math.abs(rounded).toLocaleString('en-GB')}`;
}

let dragged: HTMLElement | null = null;
let dragStartedAt = 0;

document.addEventListener('dragstart', (event) => {
  const target = event.target as HTMLElement | null;
  if (target?.closest('[data-no-drawer], select, button, a, input, textarea')) {
    event.preventDefault();
    return;
  }
  const card = target?.closest<HTMLElement>('[data-kanban-card]');
  if (!card) return;
  dragged = card;
  dragStartedAt = Date.now();
  card.classList.add('opacity-50', 'scale-[0.98]');
  event.dataTransfer?.setData('text/plain', card.dataset.id || '');
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
});

document.addEventListener('dragend', () => {
  dragged?.classList.remove('opacity-50', 'scale-[0.98]');
  dragged = null;
  document.querySelectorAll('[data-kanban-column]').forEach((column) => {
    column.classList.remove('ring-2', 'ring-[#F7BA1E]', 'bg-[#F7BA1E]/10');
  });
});

document.addEventListener('dragover', (event) => {
  const column = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-kanban-column]');
  if (!column || !dragged) return;
  event.preventDefault();
  document.querySelectorAll('[data-kanban-column]').forEach((other) => {
    const active = other === column;
    other.classList.toggle('ring-2', active);
    other.classList.toggle('ring-[#F7BA1E]', active);
    other.classList.toggle('bg-[#F7BA1E]/10', active);
  });
});

function updateKanbanRollups() {
  let liveCount = 0;
  let pipelineValue = 0;
  let stillToCollect = 0;
  let tentsInPlay = 0;

  document.querySelectorAll<HTMLElement>('[data-kanban-column]').forEach((column) => {
    const stage = column.dataset.stage || '';
    const cards = Array.from(column.querySelectorAll<HTMLElement>('[data-kanban-card]'));
    const visibleCards = cards.filter((c) => !c.classList.contains('hidden'));
    const count = visibleCards.length;
    const totalQuote = visibleCards.reduce((sum, c) => sum + Number(c.dataset.quote || 0), 0);
    const totalTents = visibleCards.reduce((sum, c) => sum + Number(c.dataset.tents || 0), 0);

    if (LIVE_STAGE_SET.has(stage)) {
      liveCount += cards.length;
      pipelineValue += cards.reduce((sum, c) => sum + Number(c.dataset.quote || 0), 0);
      stillToCollect += cards.reduce((sum, c) => sum + Number(c.dataset.collect || 0), 0);
      tentsInPlay += cards.reduce((sum, c) => sum + Number(c.dataset.tents || 0), 0);
    }

    column.querySelectorAll('[data-kanban-count], [data-kanban-count-mirror]').forEach((el) => {
      el.textContent = String(count);
    });
    const valEl = column.querySelector('[data-kanban-value]');
    if (valEl) valEl.textContent = formatGbpCompact(totalQuote);
    const tentsEl = column.querySelector('[data-kanban-tents]');
    if (tentsEl) tentsEl.textContent = `${totalTents} ${totalTents === 1 ? 'tent' : 'tents'}`;

    const isCollapsedArchive = column.dataset.collapsed === 'true';
    const emptyEl = column.querySelector('[data-kanban-empty]');
    if (emptyEl) {
      emptyEl.classList.toggle('hidden', count > 0 || isCollapsedArchive);
    }
  });

  const kpiLive = document.querySelector('[data-kpi-live]');
  const kpiPipe = document.querySelector('[data-kpi-pipeline]');
  const kpiCollect = document.querySelector('[data-kpi-collect]');
  const kpiTents = document.querySelector('[data-kpi-tents]');
  if (kpiLive) kpiLive.textContent = String(liveCount);
  if (kpiPipe) kpiPipe.textContent = formatGbpCompact(pipelineValue);
  if (kpiCollect) kpiCollect.textContent = formatGbpCompact(stillToCollect);
  if (kpiTents) kpiTents.textContent = String(tentsInPlay);
}

async function moveCardToStage(card: HTMLElement, stage: string): Promise<boolean> {
  const targetCol = document.querySelector<HTMLElement>(`[data-kanban-column][data-stage="${stage}"]`);
  if (!targetCol) return false;
  const fromCol = card.closest<HTMLElement>('[data-kanban-column]');
  if (fromCol === targetCol) return true;

  const targetList = targetCol.querySelector('[data-kanban-list]') || targetCol;
  const fromList = fromCol?.querySelector('[data-kanban-list]') || fromCol;
  const prevStage = card.dataset.stage || fromCol?.dataset.stage || '';

  targetList.prepend(card);
  card.dataset.stage = stage;
  const moveSelect = card.querySelector<HTMLSelectElement>('[data-kanban-move]');
  if (moveSelect) moveSelect.value = stage;
  updateKanbanRollups();

  try {
    await request('PUT', `${API}/jobs/${encodeURIComponent(card.dataset.id || '')}`, { stage });
    toast(`Moved to ${targetCol.dataset.label || stage}`);
    // Sync table row stage badge if present
    const row = document.querySelector<HTMLElement>(`[data-table-row][data-id="${CSS.escape(card.dataset.id || '')}"]`);
    if (row) {
      row.dataset.stage = stage;
      const badge = row.querySelector('[data-row-stage-badge]');
      if (badge) badge.textContent = targetCol.dataset.label || stage;
    }
    return true;
  } catch (error) {
    fromList?.prepend(card);
    card.dataset.stage = prevStage;
    if (moveSelect) moveSelect.value = prevStage;
    updateKanbanRollups();
    toast((error as Error).message, 'error');
    return false;
  }
}

document.addEventListener('drop', async (event) => {
  const column = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-kanban-column]');
  if (!column || !dragged) return;
  event.preventDefault();
  const card = dragged;
  const stage = column.dataset.stage;
  if (!stage) return;
  await moveCardToStage(card, stage);
});

// Keyboard-accessible stage change for kanban cards.
document.addEventListener('change', async (event) => {
  const select = event.target;
  if (!(select instanceof HTMLSelectElement) || !select.hasAttribute('data-kanban-move')) return;
  const card = select.closest<HTMLElement>('[data-kanban-card]');
  if (!card) return;
  await moveCardToStage(card, select.value);
});

// ---------- jobs workspace (filters, view toggle, archive rails, modal, slide-over drawer) ----------

interface DrawerTask {
  id: string;
  title: string;
  status: string;
  owner: string;
  dueDate: string;
  overdue: boolean;
}

interface DrawerJob {
  id: string;
  title: string;
  client: string;
  type: string;
  typeLabel: string;
  stage: string;
  stageLabel: string;
  venue: string;
  arrivalDate: string;
  arrivalFormatted: string;
  departureFormatted: string;
  daysToGo: number | null;
  guests: number;
  tents: number;
  tentsAreEstimate: boolean;
  quoteTotal: number;
  paidToDate: number;
  stillToCollect: number;
  payPct: number;
  vanSummary: string;
  siteVisitNeeded: boolean;
  siteVisitDate: string;
  agreementSigned: boolean;
  nextStepNote: string;
  computedNextStep: string;
  tasks: DrawerTask[];
}

function initJobsWorkspace() {
  const workspace = document.querySelector<HTMLElement>('[data-jobs-workspace]');
  if (!workspace) return;

  const dataEl = document.getElementById('ops-jobs-data');
  const jobsList: DrawerJob[] = dataEl?.textContent ? JSON.parse(dataEl.textContent) : [];
  const jobMap = new Map<string, DrawerJob>(jobsList.map((j) => [j.id, j]));

  // --- 1. Board / Table View Toggle ---
  const boardView = document.getElementById('jobs-board-view');
  const tableView = document.getElementById('jobs-table-view');
  const viewBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-jobs-view-btn]'));

  const setLayout = (layout: 'board' | 'table', persist = true) => {
    boardView?.classList.toggle('hidden', layout !== 'board');
    tableView?.classList.toggle('hidden', layout !== 'table');
    viewBtns.forEach((btn) => {
      const active = btn.dataset.jobsViewBtn === layout;
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
      btn.classList.toggle('bg-[#F7BA1E]', active);
      btn.classList.toggle('text-[#141613]', active);
      btn.classList.toggle('shadow-sm', active);
      btn.classList.toggle('text-stone-300', !active);
    });
    if (persist) {
      try {
        localStorage.setItem('cosy-ops-jobs-layout', layout);
      } catch {
        // ignore storage errors
      }
      const url = new URL(window.location.href);
      url.searchParams.set('layout', layout);
      window.history.replaceState({}, '', url.toString());
    }
  };

  // Respect saved preference unless explicit URL param overrides
  const urlLayout = new URL(window.location.href).searchParams.get('layout');
  if (!urlLayout) {
    try {
      const saved = localStorage.getItem('cosy-ops-jobs-layout');
      if (saved === 'table' || saved === 'board') setLayout(saved, false);
    } catch {
      // ignore
    }
  }

  viewBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      setLayout(btn.dataset.jobsViewBtn === 'table' ? 'table' : 'board');
    });
  });

  // --- 2. Collapsible Archive Columns (Closed & Lost) ---
  const archiveCols = Array.from(document.querySelectorAll<HTMLElement>('[data-archive-column]'));
  const toggleArchiveBtn = document.querySelector<HTMLButtonElement>('[data-toggle-archive-cols]');

  const setArchiveExpanded = (col: HTMLElement, expanded: boolean) => {
    col.dataset.collapsed = expanded ? 'false' : 'true';
    col.classList.toggle('lg:w-[58px]', !expanded);
    col.classList.toggle('lg:w-[270px]', expanded);
    col.querySelector('[data-archive-rail-btn]')?.classList.toggle('hidden', expanded);
    col.querySelector('[data-archive-expanded-header]')?.classList.toggle('hidden', !expanded);
    col.querySelector('[data-archive-body]')?.classList.toggle('hidden', !expanded);
    updateKanbanRollups();
    const anyOpen = archiveCols.some((c) => c.dataset.collapsed === 'false');
    if (toggleArchiveBtn) {
      toggleArchiveBtn.setAttribute('aria-pressed', anyOpen ? 'true' : 'false');
      toggleArchiveBtn.classList.toggle('bg-[#F7BA1E]/20', anyOpen);
      toggleArchiveBtn.classList.toggle('text-[#F7BA1E]', anyOpen);
      toggleArchiveBtn.classList.toggle('border-[#F7BA1E]/50', anyOpen);
    }
  };

  archiveCols.forEach((col) => {
    col.querySelector('[data-archive-rail-btn]')?.addEventListener('click', () => setArchiveExpanded(col, true));
    col.querySelector('[data-archive-collapse-btn]')?.addEventListener('click', () => setArchiveExpanded(col, false));
  });

  toggleArchiveBtn?.addEventListener('click', () => {
    const anyOpen = archiveCols.some((c) => c.dataset.collapsed === 'false');
    archiveCols.forEach((c) => setArchiveExpanded(c, !anyOpen));
  });

  // --- 3. Type Filter Chips, Search & Sort ---
  let activeType = 'all';
  let searchTerm = '';
  let sortBy = 'arrival';

  const typeBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-job-type-filter]'));
  const searchInput = document.querySelector<HTMLInputElement>('[data-jobs-search]');
  const sortSelect = document.querySelector<HTMLSelectElement>('[data-jobs-sort]');

  const compareItems = (a: HTMLElement, b: HTMLElement) => {
    if (sortBy === 'value') {
      return Number(b.dataset.quote || 0) - Number(a.dataset.quote || 0);
    }
    if (sortBy === 'days') {
      return Number(a.dataset.days || 99999) - Number(b.dataset.days || 99999);
    }
    return (a.dataset.arrival || '9999-99-99').localeCompare(b.dataset.arrival || '9999-99-99');
  };

  const applyFilterAndSort = () => {
    const q = searchTerm.trim().toLowerCase();

    // Filter & sort cards within each kanban column
    document.querySelectorAll<HTMLElement>('[data-kanban-list]').forEach((list) => {
      const cards = Array.from(list.querySelectorAll<HTMLElement>('[data-kanban-card]'));
      cards.sort(compareItems).forEach((card) => {
        const matchesType = activeType === 'all' || card.dataset.type === activeType;
        const matchesSearch = !q || (card.dataset.search || '').includes(q);
        card.classList.toggle('hidden', !(matchesType && matchesSearch));
        list.appendChild(card);
      });
    });

    // Filter & sort table rows
    const tbody = document.querySelector<HTMLElement>('[data-jobs-table-body]');
    if (tbody) {
      const rows = Array.from(tbody.querySelectorAll<HTMLElement>('[data-table-row]'));
      let visibleRows = 0;
      rows.sort(compareItems).forEach((row) => {
        const matchesType = activeType === 'all' || row.dataset.type === activeType;
        const matchesSearch = !q || (row.dataset.search || '').includes(q);
        const visible = matchesType && matchesSearch;
        row.classList.toggle('hidden', !visible);
        if (visible) visibleRows += 1;
        tbody.appendChild(row);
      });
      const countCell = document.querySelector('[data-table-total-count]');
      if (countCell) countCell.textContent = `${visibleRows} job${visibleRows === 1 ? '' : 's'}`;
    }

    updateKanbanRollups();
  };

  typeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      activeType = btn.dataset.jobTypeFilter || 'all';
      typeBtns.forEach((other) => {
        const active = other === btn;
        other.classList.toggle('bg-[#F7BA1E]', active);
        other.classList.toggle('text-[#141613]', active);
        other.classList.toggle('bg-[#1E221C]', !active);
        other.classList.toggle('text-stone-300', !active);
      });
      applyFilterAndSort();
    });
  });

  searchInput?.addEventListener('input', () => {
    searchTerm = searchInput.value;
    applyFilterAndSort();
  });

  sortSelect?.addEventListener('change', () => {
    sortBy = sortSelect.value;
    applyFilterAndSort();
  });

  // --- 4. New Job Modal ---
  const newJobModal = document.getElementById('new-job-modal');
  const openNewJobModal = () => {
    if (!newJobModal) return;
    newJobModal.classList.remove('hidden');
    newJobModal.classList.add('flex');
    newJobModal.querySelector<HTMLInputElement>('input[name="title"]')?.focus();
  };
  const closeNewJobModal = () => {
    if (!newJobModal) return;
    newJobModal.classList.add('hidden');
    newJobModal.classList.remove('flex');
  };

  document.querySelectorAll('[data-open-new-job-modal]').forEach((btn) => {
    btn.addEventListener('click', openNewJobModal);
  });
  document.querySelectorAll('[data-close-new-job-modal]').forEach((btn) => {
    btn.addEventListener('click', closeNewJobModal);
  });
  newJobModal?.addEventListener('click', (e) => {
    if (e.target === newJobModal) closeNewJobModal();
  });
  if (window.location.hash === '#new-job') {
    openNewJobModal();
  }

  // --- 5. Slide-Over Quick-Inspect Drawer ---
  const drawer = document.getElementById('job-drawer');
  const backdrop = document.getElementById('job-drawer-backdrop');
  const metaEl = document.getElementById('drawer-job-meta');
  const titleEl = document.getElementById('drawer-job-title');
  const subEl = document.getElementById('drawer-job-sub');
  const quoteEl = document.getElementById('drawer-quote');
  const paidEl = document.getElementById('drawer-paid');
  const collectEl = document.getElementById('drawer-collect');
  const vanBadgeEl = document.querySelector('#drawer-van-badge span');
  const siteBadgeEl = document.querySelector('#drawer-site-badge span');
  const nextStepInput = document.getElementById('drawer-next-step') as HTMLTextAreaElement | null;
  const agreementCheckbox = document.getElementById('drawer-agreement-signed') as HTMLInputElement | null;
  const saveStatusEl = document.getElementById('drawer-save-status');
  const tasksRatioEl = document.getElementById('drawer-tasks-ratio');
  const tasksListEl = document.getElementById('drawer-tasks-list');
  const addTaskForm = document.getElementById('drawer-add-task-form') as HTMLFormElement | null;
  const newTaskInput = document.getElementById('drawer-new-task-input') as HTMLInputElement | null;
  const fullLinkEl = document.getElementById('drawer-full-link') as HTMLAnchorElement | null;
  const stageBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-drawer-stage-btn]'));

  let activeJobId: string | null = null;
  let saveTimer: number | undefined;

  const flashSaved = () => {
    if (!saveStatusEl) return;
    saveStatusEl.classList.remove('opacity-0');
    window.setTimeout(() => saveStatusEl.classList.add('opacity-0'), 1500);
  };

  const renderDrawerStagePills = (stage: string) => {
    stageBtns.forEach((btn) => {
      const active = btn.dataset.drawerStageBtn === stage;
      btn.classList.toggle('bg-[#4F571A]', active);
      btn.classList.toggle('text-white', active);
      btn.classList.toggle('border-[#F7BA1E]', active);
      btn.classList.toggle('bg-[#1E221C]', !active);
      btn.classList.toggle('text-stone-300', !active);
      btn.classList.toggle('border-white/10', !active);
    });
  };

  const renderDrawerTasks = (job: DrawerJob) => {
    if (!tasksListEl) return;
    const done = job.tasks.filter((t) => t.status === 'done').length;
    if (tasksRatioEl) tasksRatioEl.textContent = `(${done}/${job.tasks.length})`;

    tasksListEl.innerHTML = '';
    if (job.tasks.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'text-xs text-stone-400 italic py-2';
      empty.textContent = 'No tasks on this job yet. Add one below.';
      tasksListEl.appendChild(empty);
      return;
    }

    job.tasks.forEach((task) => {
      const isDone = task.status === 'done';
      const row = document.createElement('label');
      row.className =
        'flex items-start gap-2.5 rounded-xl border border-stone-200 bg-white px-3 py-2.5 text-xs cursor-pointer hover:border-[#F7BA1E]/70 transition';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = isDone;
      cb.className = 'mt-0.5 rounded border-stone-300 text-[#4F571A] focus:ring-[#F7BA1E]';
      cb.addEventListener('change', async () => {
        const nextStatus = cb.checked ? 'done' : 'open';
        try {
          await request('PUT', `${API}/tasks/${encodeURIComponent(task.id)}`, { status: nextStatus });
          task.status = nextStatus;
          renderDrawerTasks(job);
          toast(nextStatus === 'done' ? 'Task completed' : 'Task reopened');
        } catch (error) {
          cb.checked = !cb.checked;
          toast((error as Error).message, 'error');
        }
      });

      const body = document.createElement('div');
      body.className = 'flex-1 min-w-0';
      const title = document.createElement('p');
      title.className = isDone ? 'line-through text-stone-400' : 'text-[#141613] font-medium';
      title.textContent = task.title;
      body.appendChild(title);

      if (task.dueDate) {
        const due = document.createElement('p');
        due.className = task.overdue && !isDone ? 'font-mono text-[10px] text-red-600 font-bold mt-0.5' : 'font-mono text-[10px] text-stone-400 mt-0.5';
        due.textContent = task.overdue && !isDone ? `Overdue · ${task.dueDate}` : `Due ${task.dueDate}`;
        body.appendChild(due);
      }

      row.append(cb, body);
      tasksListEl.appendChild(row);
    });
  };

  const openDrawer = (jobId: string) => {
    const job = jobMap.get(jobId);
    if (!job || !drawer || !backdrop) return;
    activeJobId = jobId;

    // Sync live stage from card DOM if moved
    const card = document.querySelector<HTMLElement>(`[data-kanban-card][data-id="${CSS.escape(jobId)}"]`);
    if (card?.dataset.stage) job.stage = card.dataset.stage;

    if (metaEl) metaEl.textContent = `${job.typeLabel.toUpperCase()} · ${job.id.toUpperCase()}`;
    if (titleEl) titleEl.textContent = job.title;
    if (subEl) {
      const daysTxt = job.daysToGo === null ? '' : job.daysToGo < 0 ? ` (${Math.abs(job.daysToGo)}d ago)` : ` (${job.daysToGo}d to go)`;
      subEl.textContent = `${job.client}${job.venue ? ` · ${job.venue}` : ''} · ${job.arrivalFormatted}${daysTxt}`;
    }
    if (quoteEl) quoteEl.textContent = formatGbpCompact(job.quoteTotal);
    if (paidEl) paidEl.textContent = formatGbpCompact(job.paidToDate);
    if (collectEl) collectEl.textContent = formatGbpCompact(job.stillToCollect);
    if (vanBadgeEl) vanBadgeEl.textContent = job.vanSummary || `${job.tents} tents`;
    if (siteBadgeEl) {
      siteBadgeEl.textContent = job.siteVisitDate
        ? `Site visit: ${job.siteVisitDate}`
        : job.siteVisitNeeded
          ? 'Site visit needed'
          : 'No site visit required';
    }
    if (nextStepInput) nextStepInput.value = job.nextStepNote || '';
    if (agreementCheckbox) agreementCheckbox.checked = Boolean(job.agreementSigned);
    if (fullLinkEl) fullLinkEl.href = `/studio/ops/jobs/${encodeURIComponent(job.id)}`;

    renderDrawerStagePills(job.stage);
    renderDrawerTasks(job);

    backdrop.classList.remove('hidden');
    drawer.classList.remove('hidden');
    drawer.classList.add('flex');
    drawer.setAttribute('aria-hidden', 'false');
    requestAnimationFrame(() => drawer.classList.remove('translate-x-full'));
  };

  const closeDrawer = () => {
    activeJobId = null;
    backdrop?.classList.add('hidden');
    drawer?.classList.add('translate-x-full');
    drawer?.setAttribute('aria-hidden', 'true');
    window.setTimeout(() => {
      if (!activeJobId) {
        drawer?.classList.add('hidden');
        drawer?.classList.remove('flex');
      }
    }, 200);
  };

  // Open drawer on card click or explicit Quick Inspect button
  document.addEventListener('click', (event) => {
    const target = event.target as HTMLElement | null;
    if (!target) return;

    const explicitBtn = target.closest<HTMLElement>('[data-open-job-drawer]');
    if (explicitBtn?.dataset.openJobDrawer) {
      openDrawer(explicitBtn.dataset.openJobDrawer);
      return;
    }

    if (target.closest('[data-close-job-drawer]') || target === backdrop) {
      closeDrawer();
      return;
    }

    // Card click opens drawer unless user clicked an interactive control or just finished dragging
    if (Date.now() - dragStartedAt < 200) return;
    if (target.closest('[data-no-drawer], select, button, a, input, textarea')) return;
    const card = target.closest<HTMLElement>('[data-kanban-card]');
    if (card?.dataset.id) {
      openDrawer(card.dataset.id);
    }
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      closeDrawer();
      closeNewJobModal();
    }
    if (event.key === 'Enter') {
      const card = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('[data-kanban-card]');
      if (card?.dataset.id && document.activeElement === card) {
        event.preventDefault();
        openDrawer(card.dataset.id);
      }
    }
  });

  // 1-click stage pills inside drawer
  stageBtns.forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!activeJobId) return;
      const nextStage = btn.dataset.drawerStageBtn;
      if (!nextStage) return;
      const card = document.querySelector<HTMLElement>(`[data-kanban-card][data-id="${CSS.escape(activeJobId)}"]`);
      const job = jobMap.get(activeJobId);
      if (card) {
        const ok = await moveCardToStage(card, nextStage);
        if (ok && job) {
          job.stage = nextStage;
          renderDrawerStagePills(nextStage);
        }
      }
    });
  });

  // Inline Next Step & Agreement Signed autosave
  const saveDrawerFields = async () => {
    if (!activeJobId) return;
    const job = jobMap.get(activeJobId);
    if (!job) return;
    const nextStepNote = nextStepInput?.value.trim() || '';
    const agreementSigned = Boolean(agreementCheckbox?.checked);
    try {
      await request('PUT', `${API}/jobs/${encodeURIComponent(activeJobId)}`, {
        nextStepNote,
        agreementSigned,
      });
      job.nextStepNote = nextStepNote;
      job.agreementSigned = agreementSigned;
      const cardNext = document.querySelector<HTMLElement>(
        `[data-kanban-card][data-id="${CSS.escape(activeJobId)}"] [data-card-next-step]`,
      );
      if (cardNext) cardNext.textContent = nextStepNote || job.computedNextStep;
      flashSaved();
    } catch (error) {
      toast((error as Error).message, 'error');
    }
  };

  nextStepInput?.addEventListener('input', () => {
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(saveDrawerFields, 650);
  });
  nextStepInput?.addEventListener('blur', () => {
    window.clearTimeout(saveTimer);
    saveDrawerFields();
  });
  agreementCheckbox?.addEventListener('change', saveDrawerFields);

  // Add quick task inside drawer
  addTaskForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!activeJobId || !newTaskInput) return;
    const title = newTaskInput.value.trim();
    if (!title) return;
    const job = jobMap.get(activeJobId);
    if (!job) return;
    try {
      const data = await request('POST', `${API}/tasks`, {
        jobId: activeJobId,
        title,
        owner: 'jeremie',
        type: 'manual',
        status: 'open',
      });
      const rec = data.record as { id?: string; title?: string; status?: string; owner?: string } | undefined;
      job.tasks.unshift({
        id: rec?.id || `task-${Date.now()}`,
        title: rec?.title || title,
        status: rec?.status || 'open',
        owner: rec?.owner || 'jeremie',
        dueDate: '',
        overdue: false,
      });
      newTaskInput.value = '';
      renderDrawerTasks(job);
      toast('Task added');
    } catch (error) {
      toast((error as Error).message, 'error');
    }
  });
}

initJobsWorkspace();

export {};
