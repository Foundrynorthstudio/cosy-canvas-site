import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      'cloudflare:workers': fileURLToPath(new URL('./test/helpers/cloudflare-workers.ts', import.meta.url)),
    },
  },
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    server: {
      // These import `cloudflare:workers`; inlining lets the alias above apply to them.
      deps: { inline: ['agents', '@cloudflare/workers-oauth-provider', 'partyserver'] },
    },
  },
});
