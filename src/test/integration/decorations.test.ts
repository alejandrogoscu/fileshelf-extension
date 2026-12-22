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

  test('first-level entries are never dimmed, even when a filter matches them', async () => {
    // `**/__init__.py` is a FileShelf filter in the test instance's user settings.
    await writeConfig(api, {
      version: 1,
      entries: ['pipeline/__init__.py', 'pipeline/raw/__init__.py'],
      colors: { 'pipeline/raw/__init__.py': 'red' },
    });
    api.store.showHidden = true;
    assert.strictEqual(await colorOf(toShelfUri(fixtureUri('pipeline/__init__.py'))), undefined);
    assert.strictEqual(await colorOf(toShelfUri(fixtureUri('pipeline/raw/__init__.py'))), 'fileShelf.color.red');
  });

  test('a hidden first-level entry keeps its color with showHidden', async () => {
    await writeConfig(api, {
      version: 1,
      entries: ['pipeline'],
      hidden: ['pipeline'],
      colors: { pipeline: 'blue' },
    });
    api.store.showHidden = true;
    assert.strictEqual(await colorOf(toShelfUri(fixtureUri('pipeline'))), 'fileShelf.color.blue');
  });

  test('everything inside a hidden folder is dimmed, even with a color of its own', async () => {
    await writeConfig(api, {
      version: 1,
      entries: ['pipeline'],
      hidden: ['pipeline/raw'],
      colors: { pipeline: 'blue', 'pipeline/raw/store.py': 'red' },
    });
    api.store.showHidden = true;
    assert.strictEqual(await colorOf(toShelfUri(fixtureUri('pipeline/raw/store.py'))), 'disabledForeground');
  });

  test('everything inside a filtered folder is dimmed, even with a color of its own', async () => {
    await writeConfig(api, {
      version: 1,
      entries: ['pipeline'],
      exclude: ['**/staging'],
      colors: { pipeline: 'blue', 'pipeline/staging/merge.py': 'red' },
    });
    api.store.showHidden = true;
    assert.strictEqual(await colorOf(toShelfUri(fixtureUri('pipeline/staging/merge.py'))), 'disabledForeground');
  });

  test('what a hidden first-level entry contains keeps its color', async () => {
    await writeConfig(api, {
      version: 1,
      entries: ['pipeline'],
      hidden: ['pipeline'],
      colors: { pipeline: 'blue' },
    });
    api.store.showHidden = true;
    assert.strictEqual(await colorOf(toShelfUri(fixtureUri('pipeline/cli.py'))), 'fileShelf.color.blue');
  });

  test('with nested entries, the nearest one decides', async () => {
    await writeConfig(api, {
      version: 1,
      entries: ['pipeline', 'pipeline/staging'],
      hidden: ['pipeline/staging'],
      colors: { pipeline: 'blue' },
    });
    api.store.showHidden = true;
    assert.strictEqual(await colorOf(toShelfUri(fixtureUri('pipeline/staging/merge.py'))), 'fileShelf.color.blue');
  });

  test('installing changes the default color customizations, so the colors show without a reload', () => {
    // VS Code registers contributed colors on install, but only writes their CSS variables when a theme
    // is applied or `workbench.colorCustomizations` changes. The `[FileShelf]` default (a theme that does
    // not exist: it colors nothing) is that change. Without it, the colors need a window reload.
    const defaults: unknown = vscode.workspace.getConfiguration('workbench').inspect('colorCustomizations')?.defaultValue;
    assert.ok(typeof defaults === 'object' && defaults !== null && '[FileShelf]' in defaults);
    assert.deepStrictEqual(defaults['[FileShelf]'], {});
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
