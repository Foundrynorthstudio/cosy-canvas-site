import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Who a piece of server work is running for. Work running as `claude` (the /api/v1 API and MCP)
 * must never contact customers or third parties, so every outbound path checks this first.
 */
export type ChangeSource = 'claude';

const storage = new AsyncLocalStorage<{ source: ChangeSource }>();

export class OutboundBlockedError extends Error {
  constructor(channel: string) {
    super(`${channel} is blocked for changes made through the Claude API.`);
    this.name = 'OutboundBlockedError';
  }
}

export function runAsSource<T>(source: ChangeSource, work: () => T): T {
  return storage.run({ source }, work);
}

export function currentSource(): ChangeSource | null {
  return storage.getStore()?.source ?? null;
}

export function isOutboundSuppressed(): boolean {
  return currentSource() === 'claude';
}

export function assertOutboundAllowed(channel: string): void {
  if (isOutboundSuppressed()) throw new OutboundBlockedError(channel);
}
