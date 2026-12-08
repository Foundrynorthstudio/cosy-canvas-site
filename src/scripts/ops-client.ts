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

let dragged: HTMLElement | null = null;

document.addEventListener('dragstart', (event) => {
  const card = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-kanban-card]');
  if (!card) return;
  dragged = card;
  card.classList.add('opacity-50');
  event.dataTransfer?.setData('text/plain', card.dataset.id || '');
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
});

document.addEventListener('dragend', () => {
  dragged?.classList.remove('opacity-50');
  dragged = null;
  document.querySelectorAll('[data-kanban-column]').forEach((column) => column.classList.remove('ring-2', 'ring-[#F7BA1E]'));
});

document.addEventListener('dragover', (event) => {
  const column = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-kanban-column]');
  if (!column || !dragged) return;
  event.preventDefault();
  document.querySelectorAll('[data-kanban-column]').forEach((other) => {
    other.classList.toggle('ring-2', other === column);
    other.classList.toggle('ring-[#F7BA1E]', other === column);
  });
});

function updateColumnCounts() {
  document.querySelectorAll<HTMLElement>('[data-kanban-column]').forEach((column) => {
    const count = column.querySelectorAll('[data-kanban-card]').length;
    const label = column.querySelector('[data-kanban-count]');
    if (label) label.textContent = String(count);
    column.querySelector('[data-kanban-empty]')?.classList.toggle('hidden', count > 0);
  });
}

document.addEventListener('drop', async (event) => {
  const column = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-kanban-column]');
  if (!column || !dragged) return;
  event.preventDefault();
  const card = dragged;
  const stage = column.dataset.stage;
  const from = card.closest<HTMLElement>('[data-kanban-column]');
  if (!stage || from === column) return;
  const list = column.querySelector('[data-kanban-list]') || column;
  list.prepend(card);
  updateColumnCounts();
  try {
    await request('PUT', `${API}/jobs/${encodeURIComponent(card.dataset.id || '')}`, { stage });
    toast(`Moved to ${column.dataset.label || stage}`);
  } catch (error) {
    (from?.querySelector('[data-kanban-list]') || from)?.prepend(card);
    updateColumnCounts();
    toast((error as Error).message, 'error');
  }
});

// Keyboard-accessible stage change for kanban cards.
document.addEventListener('change', async (event) => {
  const select = event.target;
  if (!(select instanceof HTMLSelectElement) || !select.hasAttribute('data-kanban-move')) return;
  const card = select.closest<HTMLElement>('[data-kanban-card]');
  const column = document.querySelector<HTMLElement>(`[data-kanban-column][data-stage="${select.value}"]`);
  if (!card || !column) return;
  try {
    await request('PUT', `${API}/jobs/${encodeURIComponent(card.dataset.id || '')}`, { stage: select.value });
    (column.querySelector('[data-kanban-list]') || column).prepend(card);
    updateColumnCounts();
    toast(`Moved to ${column.dataset.label || select.value}`);
  } catch (error) {
    toast((error as Error).message, 'error');
  }
});

export {};
