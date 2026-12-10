import { readJsonStore, STORE_KEYS, writeJsonStore } from './cloud-kv';

type StoreName = keyof typeof STORE_KEYS;

interface CollectionFile<T> {
  items: T[];
}

/** One write chain per store, so concurrent requests in the same isolate cannot clobber each other. */
const chains = new Map<StoreName, Promise<unknown>>();

export async function readCollection<T>(store: StoreName): Promise<T[]> {
  try {
    const data = await readJsonStore<CollectionFile<T>>(store);
    return Array.isArray(data?.items) ? data.items : [];
  } catch (error) {
    console.error(`[json-collection] read ${store} failed`, error);
    return [];
  }
}

/** Read-modify-write one collection. `work` returns the next items and a result for the caller. */
export function mutateCollection<T, R>(
  store: StoreName,
  work: (items: T[]) => { items: T[]; result: R } | Promise<{ items: T[]; result: R }>,
): Promise<R> {
  const previous = chains.get(store) ?? Promise.resolve();
  const run = previous.then(async () => {
    const items = await readCollection<T>(store);
    const next = await work(items);
    const ok = await writeJsonStore(store, { items: next.items } satisfies CollectionFile<T>);
    if (!ok) throw new Error(`Could not save ${store}.`);
    return next.result;
  });
  chains.set(
    store,
    run.then(
      () => undefined,
      () => undefined,
    ),
  );
  return run;
}
