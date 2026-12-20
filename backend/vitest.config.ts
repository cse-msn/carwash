import { defineConfig } from 'vitest/config';
export default defineConfig(async () => ({
  test: { globalSetup: ['./test/globalSetup.ts'], fileParallelism: false, sequence: { sequencer: (await import('./test/sequencer.ts')).default }, testTimeout: 30000, hookTimeout: 120000, include: ['test/**/*.test.ts'] },
}));
