import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Only our own tests: _scratch/epg contains the cloned grabber with its own test files.
    include: ['test/**/*.test.ts'],
  },
});
