import * as assert from 'node:assert';
import * as vscode from 'vscode';
import { rel } from '../../core/testHelpers';
import type { FileShelfApi } from '../../extension';
import type { ShelfNode } from '../../extension/shelfTree';
import { toFileUri, toShelfUri } from '../../extension/shelfUri';
import { childNode, deleteConfig, fixtureUri, getApi, labelOf, writeConfig } from './helpers';

suite('ShelfTreeProvider', () => {
  let api: FileShelfApi;

  const children = (node?: ShelfNode): Promise<ShelfNode[]> => api.tree.getChildren(node);
  const labels = (nodes: readonly ShelfNode[]): string[] => nodes.map((node) => labelOf(api.tree.getTreeItem(node)));

  const child = (parent: ShelfNode | undefined, label: string): Promise<ShelfNode> => childNode(api, parent, label);

  suiteSetup(async () => {
    api = await getApi();
  });

  teardown(async () => {
    api.store.showHidden = false;
    await deleteConfig(api);
  });

  test('the fileshelf URI round-trips to the exact file URI', () => {
    const uri = fixtureUri('notas con espacios/año #1.md');
    const shelfUri = toShelfUri(uri);
    assert.strictEqual(shelfUri.scheme, 'fileshelf');
    assert.strictEqual(toFileUri(shelfUri).toString(), uri.toString());
    assert.strictEqual(toFileUri(shelfUri).fsPath, uri.fsPath);
  });

  test('without fileshelf.json the shelf is empty', async () => {
    assert.deepStrictEqual(await children(), []);
  });

  test('entries are the roots, and children skip filtered items', async () => {
    await writeConfig(api, { version: 1, entries: ['pipeline'] });
    const roots = await children();
    assert.deepStrictEqual(labels(roots), ['pipeline']);
    const [pipeline] = roots;
    assert.ok(pipeline);
    assert.strictEqual(api.tree.getTreeItem(pipeline).contextValue, 'entry');
    assert.deepStrictEqual(labels(await children(pipeline)), ['raw', 'staging', 'cli.py']);
  });

  test('folders and files get their tree item shape', async () => {
    await writeConfig(api, { version: 1, entries: ['pipeline'] });
    const pipeline = await child(undefined, 'pipeline');
    const staging = api.tree.getTreeItem(await child(pipeline, 'staging'));
    const cli = api.tree.getTreeItem(await child(pipeline, 'cli.py'));

    assert.strictEqual(staging.contextValue, 'dir');
    assert.strictEqual(staging.collapsibleState, vscode.TreeItemCollapsibleState.Collapsed);
    assert.strictEqual(staging.resourceUri?.scheme, 'fileshelf');

    assert.strictEqual(cli.contextValue, 'file');
    assert.strictEqual(cli.collapsibleState, vscode.TreeItemCollapsibleState.None);
    assert.strictEqual(cli.command?.command, 'vscode.open');
    assert.deepStrictEqual(
      cli.command.arguments?.map((arg: unknown) => String(arg)),
      [fixtureUri('pipeline/cli.py').toString()],
    );
  });

  test('hidden items disappear, and come back dimmed with showHidden', async () => {
    await writeConfig(api, { version: 1, entries: ['pipeline'], hidden: ['pipeline/raw'] });
    const pipeline = await child(undefined, 'pipeline');
    assert.deepStrictEqual(labels(await children(pipeline)), ['staging', 'cli.py']);

    api.store.showHidden = true;
    const raw = api.tree.getTreeItem(await child(pipeline, 'raw'));
    assert.strictEqual(raw.contextValue, 'dir.hidden');
    assert.strictEqual(raw.description, 'hidden');
  });

  test('everything inside a hidden folder is hidden too, and only the folder says so', async () => {
    await writeConfig(api, { version: 1, entries: ['pipeline'], hidden: ['pipeline/raw'] });
    api.store.showHidden = true;
    const raw = await child(await child(undefined, 'pipeline'), 'raw');
    assert.strictEqual(api.tree.getTreeItem(raw).description, 'hidden');
    // `__init__.py` also matches a filter of the test instance.
    for (const name of ['store.py', '__init__.py']) {
      const item = api.tree.getTreeItem(await child(raw, name));
      assert.strictEqual(item.contextValue, 'file.hidden');
      assert.strictEqual(item.description, undefined);
    }
  });

  test('a folder inside a hidden folder is hidden too', async () => {
    // The fixture has no folder this deep: made for this test only.
    const archive = fixtureUri('pipeline/raw/archive');
    await vscode.workspace.fs.createDirectory(archive);
    try {
      await writeConfig(api, { version: 1, entries: ['pipeline'], hidden: ['pipeline/raw'] });
      api.store.showHidden = true;
      const raw = await child(await child(undefined, 'pipeline'), 'raw');
      const item = api.tree.getTreeItem(await child(raw, 'archive'));
      assert.strictEqual(item.contextValue, 'dir.hidden');
      assert.strictEqual(item.description, undefined);
    } finally {
      await vscode.workspace.fs.delete(archive, { recursive: true });
    }
  });

  test('everything inside a filtered folder is filtered too, without the by-name option', async () => {
    await writeConfig(api, { version: 1, entries: ['pipeline'], exclude: ['**/staging', '**/merge.py'] });
    api.store.showHidden = true;
    const staging = await child(await child(undefined, 'pipeline'), 'staging');
    assert.strictEqual(api.tree.getTreeItem(staging).contextValue, 'dir.filtered.byName');
    const merge = api.tree.getTreeItem(await child(staging, 'merge.py'));
    assert.strictEqual(merge.contextValue, 'file.filtered');
    assert.strictEqual(merge.description, undefined);
  });

  test('with showHidden, filtered items come back marked as filtered, files.exclude never', async () => {
    await writeConfig(api, { version: 1, entries: ['pipeline'] });
    api.store.showHidden = true;
    const pipeline = await child(undefined, 'pipeline');
    const names = labels(await children(pipeline));
    assert.ok(names.includes('__init__.py'), `__init__.py should show: ${names.join(', ')}`);
    assert.ok(!names.includes('scratch.tmp'), 'files.exclude never shows');
    const init = api.tree.getTreeItem(await child(pipeline, '__init__.py'));
    assert.strictEqual(init.contextValue, 'file.filtered');
    assert.strictEqual(init.description, 'filtered');
  });

  test('a filtered item whose name pattern is in the project exclude is marked byName', async () => {
    await writeConfig(api, { version: 1, entries: ['pipeline'], exclude: ['**/__init__.py'] });
    api.store.showHidden = true;
    const init = api.tree.getTreeItem(await child(await child(undefined, 'pipeline'), '__init__.py'));
    assert.strictEqual(init.contextValue, 'file.filtered.byName');
  });

  test('a path in shown shows although filtered, plainly', async () => {
    await writeConfig(api, { version: 1, entries: ['pipeline'], shown: ['pipeline/__init__.py'] });
    const init = api.tree.getTreeItem(await child(await child(undefined, 'pipeline'), '__init__.py'));
    assert.strictEqual(init.contextValue, 'file.shown');
    assert.strictEqual(init.description, undefined);
  });

  test('a path both shown and hidden counts as hidden', async () => {
    await writeConfig(api, {
      version: 1,
      entries: ['pipeline'],
      shown: ['pipeline/__init__.py'],
      hidden: ['pipeline/__init__.py'],
    });
    const pipeline = await child(undefined, 'pipeline');
    assert.ok(!labels(await children(pipeline)).includes('__init__.py'));
    api.store.showHidden = true;
    const init = api.tree.getTreeItem(await child(pipeline, '__init__.py'));
    assert.strictEqual(init.contextValue, 'file.hidden');
    assert.strictEqual(init.description, 'hidden');
  });

  test('children are sorted naturally and case-insensitively', async () => {
    await writeConfig(api, { version: 1, entries: ['pipeline'] });
    const staging = await child(await child(undefined, 'pipeline'), 'staging');
    assert.deepStrictEqual(labels(await children(staging)), ['merge.py', 'Stage.py']);
  });

  test('nested entries are both roots, with distinct ids for the same file', async () => {
    await writeConfig(api, { version: 1, entries: ['pipeline', 'pipeline/staging'] });
    const [pipeline, staging, ...rest] = await children();
    assert.ok(pipeline && staging);
    assert.deepStrictEqual(labels([pipeline, staging, ...rest]), ['pipeline', 'staging']);

    const viaPipeline = await child(await child(pipeline, 'staging'), 'merge.py');
    const viaStaging = await child(staging, 'merge.py');
    assert.notStrictEqual(api.tree.getTreeItem(viaPipeline).id, api.tree.getTreeItem(viaStaging).id);
  });

  test('an entry whose folder does not exist is "not found" and has no children', async () => {
    await writeConfig(api, { version: 1, entries: ['no-existe'] });
    const [entry] = await children();
    assert.ok(entry?.kind === 'entry');
    assert.strictEqual(entry.target, 'missing');
    const item = api.tree.getTreeItem(entry);
    assert.strictEqual(item.description, 'not found');
    assert.strictEqual(item.contextValue, 'entry.missing');
    assert.strictEqual(item.collapsibleState, vscode.TreeItemCollapsibleState.None);
    assert.deepStrictEqual(await children(entry), []);
  });

  test('a file entry opens with one click and has no children', async () => {
    await writeConfig(api, { version: 1, entries: ['pipeline/cli.py'] });
    const [entry, ...rest] = await children();
    assert.deepStrictEqual(rest, []);
    assert.ok(entry?.kind === 'entry');
    assert.strictEqual(entry.target, 'file');
    const item = api.tree.getTreeItem(entry);
    assert.strictEqual(labelOf(item), 'cli.py');
    assert.strictEqual(item.contextValue, 'entry.file');
    assert.strictEqual(item.collapsibleState, vscode.TreeItemCollapsibleState.None);
    assert.strictEqual(item.resourceUri?.scheme, 'fileshelf');
    assert.strictEqual(item.command?.command, 'vscode.open');
    assert.deepStrictEqual(
      item.command.arguments?.map((arg: unknown) => String(arg)),
      [fixtureUri('pipeline/cli.py').toString()],
    );
    assert.deepStrictEqual(await children(entry), []);
  });

  test('a file entry shows even when a filter matches it', async () => {
    await writeConfig(api, { version: 1, entries: ['pipeline/__init__.py'] });
    const [entry] = await children();
    assert.ok(entry?.kind === 'entry');
    assert.strictEqual(entry.target, 'file');
    assert.strictEqual(labelOf(api.tree.getTreeItem(entry)), '__init__.py');
  });

  test('a missing file entry is "not found"', async () => {
    await writeConfig(api, { version: 1, entries: ['no-existe.py'] });
    const [entry] = await children();
    assert.ok(entry?.kind === 'entry');
    assert.strictEqual(entry.target, 'missing');
    const item = api.tree.getTreeItem(entry);
    assert.strictEqual(item.description, 'not found');
    assert.strictEqual(item.contextValue, 'entry.missing');
  });

  test('an invalid fileshelf.json gives a single error node', async () => {
    await writeConfig(api, '{ "version": 1, ');
    const roots = await children();
    assert.strictEqual(roots.length, 1);
    assert.strictEqual(roots[0]?.kind, 'invalid');
    const item = api.tree.getTreeItem(roots[0]);
    assert.strictEqual(labelOf(item), 'fileshelf.json is not valid');
    assert.strictEqual(item.contextValue, 'invalid');
    assert.strictEqual(item.command?.command, 'vscode.open');
  });

  test('findNodes returns every delivered node with that path', async () => {
    await writeConfig(api, { version: 1, entries: ['pipeline', 'pipeline/staging'] });
    const [pipeline, staging] = await children();
    assert.ok(pipeline && staging);
    await child(pipeline, 'staging');

    const found = api.tree.findNodes({ folder: pipeline.folder, path: rel('pipeline/staging') });
    assert.deepStrictEqual(found.map((node) => node.kind).sort(), ['dir', 'entry']);
    assert.ok(found.includes(staging), 'findNodes returns the delivered instances');
  });
});
