import { defineWorkersConfig } from '@cloudflare/vitest-pool-workers/config';

export default defineWorkersConfig({
  test: {
    poolOptions: {
      workers: {
        wrangler: { configPath: './wrangler.toml' },
        miniflare: {
          // Add D1 database bindings for testing
          d1Databases: {
            DB: 'auction-actors-db',
          },
        },
      },
    },
    include: ['src/**/*.test.ts', 'src/**/*.integration.test.ts'],
  },
});
