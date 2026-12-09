/** In-memory KV with the subset of the Workers KV API the app uses, listing keys in lexicographic order. */
export class FakeKV {
  readonly data = new Map<string, string>();
  failPuts = new Set<string>();

  async get(key: string, type?: 'text' | 'json' | { type?: string }): Promise<unknown> {
    const raw = this.data.get(key);
    if (raw === undefined) return null;
    const kind = typeof type === 'object' ? type?.type : type;
    return kind === 'json' ? JSON.parse(raw) : raw;
  }

  async put(key: string, value: string, _options?: unknown): Promise<void> {
    if (this.failPuts.has(key)) throw new Error(`KV put failed for ${key}`);
    this.data.set(key, value);
  }

  async delete(key: string): Promise<void> {
    this.data.delete(key);
  }

  async list(options: { prefix?: string; cursor?: string; limit?: number } = {}) {
    const prefix = options.prefix ?? '';
    const names = [...this.data.keys()].filter((name) => name.startsWith(prefix)).sort();
    const start = options.cursor ? Number(options.cursor) : 0;
    const limit = options.limit ?? 1000;
    const page = names.slice(start, start + limit);
    const done = start + limit >= names.length;
    return { keys: page.map((name) => ({ name })), list_complete: done, ...(done ? {} : { cursor: String(start + limit) }) };
  }

  json<T>(key: string): T | null {
    const raw = this.data.get(key);
    return raw === undefined ? null : (JSON.parse(raw) as T);
  }
}
