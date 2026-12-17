import { build } from 'esbuild';

await build({
  entryPoints: ['src/extension.ts'],
  outfile: 'dist/extension.js',
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['vscode'],
  // jsonc-parser's UMD build requires its modules dynamically, which esbuild cannot follow.
  mainFields: ['module', 'main'],
  sourcemap: true,
  logLevel: 'info',
});
