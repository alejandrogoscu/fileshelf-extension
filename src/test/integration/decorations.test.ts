import * as assert from 'node:assert';
import * as vscode from 'vscode';
import type { FileShelfApi } from '../../extension';
import { toShelfUri } from '../../extension/shelfUri';
import { deleteConfig, fixtureUri, getApi, writeConfig } from './helpers';

suite('ShelfDecorationProvider', () => {
  let api: FileShelfApi;

  async function colorOf(uri: vscode.Uri): Promise<string | undefined> {
    const decoration = await api.decorations.provideFileDecoration(uri);
    return decoration?.color?.id;
  }

  suiteSetup(async () => {
    api = await getApi();
  });

  teardown(async () => {
    api.store.showHidden = false;
    await deleteConfig(api);
  });

  test('colors follow inheritance, only for fileshelf URIs', async () => {
    await writeConfig(api, {
      version: 1,
      entries: ['pipeline'],
      colors: { pipeline: 'blue', 'pipeline/staging': 'green' },
    });
    const merge = fixtureUri('pipeline/staging/merge.py');

    assert.strictEqual(await colorOf(merge), undefined, 'the color must not leak into the Explorer');
    assert.strictEqual(await colorOf(toShelfUri(merge)), 'fileShelf.color.green');
    assert.strictEqual(await colorOf(toShelfUri(fixtureUri('pipeline/cli.py'))), 'fileShelf.color.blue');
    assert.strictEqual(await colorOf(toShelfUri(fixtureUri('notas con espacios/año #1.md'))), undefined);
  });

  test('paths with spaces, # and accents get their color', async () => {
    await writeConfig(api, { version: 1, entries: ['notas con espacios'], colors: { 'notas con espacios': 'red' } });
    assert.strictEqual(
      await colorOf(toShelfUri(fixtureUri('notas con espacios/año #1.md'))),
      'fileShelf.color.red',
    );
  });

  test('hidden items shown with showHidden are dimmed', async () => {
    await writeConfig(api, {
      version: 1,
      entries: ['pipeline'],
      hidden: ['pipeline/raw'],
      colors: { pipeline: 'blue' },
    });
    api.store.showHidden = true;
    assert.strictEqual(await colorOf(toShelfUri(fixtureUri('pipeline/raw'))), 'disabledForeground');
  });

  test('filtered items shown with showHidden are dimmed', async () => {
    await writeConfig(api, { version: 1, entries: ['pipeline'], colors: { pipeline: 'blue' } });
    api.store.showHidden = true;
    assert.strictEqual(await colorOf(toShelfUri(fixtureUri('pipeline/__init__.py'))), 'disabledForeground');
  });

  test('a store change asks VS Code to refresh every decoration', async () => {
    let refreshed = false;
    const listener = api.decorations.onDidChangeFileDecorations(() => {
      refreshed = true;
    });
    try {
      api.store.showHidden = true;
      assert.strictEqual(refreshed, true);
    } finally {
      listener.dispose();
    }
  });
});
