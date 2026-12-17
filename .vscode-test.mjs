import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig } from '@vscode/test-cli';

// The filters the tests rely on live in the test instance's user settings, as a
// real user would set them, so the fixture itself (also opened by F5) hides nothing.
const userDataDir = join(import.meta.dirname, '.vscode-test', 'user-data');
mkdirSync(join(userDataDir, 'User'), { recursive: true });
writeFileSync(
  join(userDataDir, 'User', 'settings.json'),
  JSON.stringify({ 'fileShelf.exclude': ['**/__init__.py'], 'files.exclude': { '**/*.tmp': true } }, undefined, 2),
);

export default defineConfig({
  files: 'out/test/integration/**/*.test.js',
  workspaceFolder: 'test-fixtures/workspace',
  launchArgs: [`--user-data-dir=${userDataDir}`],
  mocha: { ui: 'tdd', timeout: 20000 },
});
