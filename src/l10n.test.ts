import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';

const root = join(__dirname, '..');

function readJson(relative: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(readFileSync(join(root, relative), 'utf8'));
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`${relative} must be a JSON object`);
  }
  return Object.fromEntries(Object.entries(parsed));
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return full.endsWith('.ts') && !full.endsWith('.test.ts') ? [full] : [];
  });
}

describe('localization', () => {
  const nls = readJson('package.nls.json');
  const nlsEs = readJson('package.nls.es.json');

  test('package.nls files have exactly the same keys', () => {
    expect(Object.keys(nlsEs).sort()).toEqual(Object.keys(nls).sort());
  });

  test('every %key% in package.json exists in package.nls.json', () => {
    const text = readFileSync(join(root, 'package.json'), 'utf8');
    const keys = [...text.matchAll(/"%([^%"]+)%"/g)].map((m) => m[1]);
    const missing = keys.filter((key) => key !== undefined && !(key in nls));
    expect(missing).toEqual([]);
  });

  test('every l10n.t literal has a Spanish bundle entry', () => {
    const bundle = readJson(join('l10n', 'bundle.l10n.es.json'));
    const literals = sourceFiles(join(root, 'src')).flatMap((file) =>
      [...readFileSync(file, 'utf8').matchAll(/l10n\.t\(\s*'([^']+)'/g)].map((m) => m[1]),
    );
    const missing = literals.filter((text) => text !== undefined && !(text in bundle));
    expect(missing).toEqual([]);
  });
});
