import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/l10n.test.ts', 'src/core/**/*.test.ts', 'src/extension/batch.test.ts'],
  },
});
