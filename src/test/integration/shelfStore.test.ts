import * as assert from 'node:assert';
import * as vscode from 'vscode';
import { createConfigText } from '../../core/edits';
import { rel } from '../../core/testHelpers';
import type { FileShelfApi } from '../../extension';
import {
  configUri,
  deleteConfig,
  fixtureFolder,
  getApi,
  readConfigFile,
  stateOf,
  waitFor,
  writeConfig,
} from './helpers';

suite('ShelfStore', () => {
  let api: FileShelfApi;

  suiteSetup(async () => {
    api = await getApi();
  });

  teardown(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await deleteConfig(api);
  });

  test('without fileshelf.json the state is absent', async () => {
    await deleteConfig(api);
    assert.strictEqual(stateOf(api).kind, 'absent');
  });

  test('files.exclude is an exclusion and fileShelf.exclude a filter, kept apart', () => {
    const shelf = api.store.folders[0];
    assert.ok(shelf);
    assert.strictEqual(shelf.isExcluded(rel('pipeline/scratch.tmp')), true);
    assert.strictEqual(shelf.isFiltered(rel('pipeline/scratch.tmp')), false);
    assert.strictEqual(shelf.isFiltered(rel('pipeline/__init__.py')), true);
    assert.strictEqual(shelf.isExcluded(rel('pipeline/__init__.py')), false);
    assert.strictEqual(shelf.isFiltered(rel('pipeline/cli.py')), false);
    assert.strictEqual(shelf.isExcluded(rel('pipeline/cli.py')), false);
  });

  test('the shelf exclude of fileshelf.json is a filter too', async () => {
    await writeConfig(api, { version: 1, exclude: ['**/merge.py'], entries: ['pipeline'] });
    assert.strictEqual(api.store.folders[0]?.isFiltered(rel('pipeline/staging/merge.py')), true);
  });

  test('update writes the file, reloads and fires onDidChange', async () => {
    let fired = false;
    const listener = api.store.onDidChange(() => {
      fired = true;
    });
    try {
      const result = await api.store.update({
        folder: fixtureFolder(),
        op: (text) => {
          assert.strictEqual(text, undefined);
          return createConfigText(rel('pipeline'));
        },
      });
      assert.deepStrictEqual(result, { kind: 'written' });
      assert.match(await readConfigFile(), /"pipeline"/);
      assert.strictEqual(fired, true);
      assert.strictEqual(stateOf(api).kind, 'ok');
    } finally {
      listener.dispose();
    }
  });

  test('once update resolves, the state already shows the write', async () => {
    // Each write also wakes the file watcher, whose reload races the store's own one.
    await writeConfig(api, createConfigText(rel('pipeline')));
    for (let round = 0; round < 40; round += 1) {
      const hidden = round % 2 === 0 ? ['pipeline/cli.py'] : [];
      await api.store.update({
        folder: fixtureFolder(),
        op: () => JSON.stringify({ version: 1, entries: ['pipeline'], hidden }),
      });
      const state = stateOf(api);
      assert.ok(state.kind === 'ok');
      assert.deepStrictEqual([...state.config.hidden], hidden, `round ${round}`);
    }
  });

  test('an op with nothing to change writes nothing', async () => {
    const original = createConfigText(rel('pipeline'));
    await writeConfig(api, original);
    const before = await vscode.workspace.fs.stat(configUri());

    const same = await api.store.update({ folder: fixtureFolder(), op: (text) => text });
    const none = await api.store.update({ folder: fixtureFolder(), op: () => undefined });

    assert.deepStrictEqual(same, { kind: 'unchanged' });
    assert.deepStrictEqual(none, { kind: 'unchanged' });
    assert.strictEqual((await vscode.workspace.fs.stat(configUri())).mtime, before.mtime);
    assert.strictEqual(await readConfigFile(), original);
  });

  test('an op returning undefined on a missing file creates nothing', async () => {
    const result = await api.store.update({ folder: fixtureFolder(), op: () => undefined });
    assert.deepStrictEqual(result, { kind: 'unchanged' });
    assert.strictEqual(stateOf(api).kind, 'absent');
    await assert.rejects(Promise.resolve(vscode.workspace.fs.stat(configUri())));
  });

  test('a broken file is invalid and update refuses to touch it', async () => {
    const broken = '{ "version": 1, ';
    await vscode.workspace.fs.writeFile(configUri(), new TextEncoder().encode(broken));
    await waitFor(() => stateOf(api).kind === 'invalid', 'the invalid state');

    const result = await api.store.update({ folder: fixtureFolder(), op: () => createConfigText(rel('pipeline')) });

    assert.deepStrictEqual(result, { kind: 'refused', reason: 'invalid' });
    assert.strictEqual(await readConfigFile(), broken);
  });

  test('update refuses while fileshelf.json has unsaved changes', async () => {
    const original = createConfigText(rel('pipeline'));
    await writeConfig(api, original);
    const document = await vscode.workspace.openTextDocument(configUri());
    await vscode.window.showTextDocument(document);
    const edit = new vscode.WorkspaceEdit();
    edit.insert(configUri(), new vscode.Position(0, 0), '// unsaved\n');
    assert.strictEqual(await vscode.workspace.applyEdit(edit), true);
    assert.strictEqual(document.isDirty, true);

    try {
      const result = await api.store.update({ folder: fixtureFolder(), op: () => '{ "version": 1 }' });

      assert.deepStrictEqual(result, { kind: 'refused', reason: 'dirty' });
      assert.strictEqual(await readConfigFile(), original);
    } finally {
      await vscode.commands.executeCommand('workbench.action.files.revert');
    }
  });

  test('deleting the file while in use makes the state absent again', async () => {
    await writeConfig(api, { version: 1, entries: ['pipeline'] });
    await vscode.workspace.fs.delete(configUri());
    await waitFor(() => stateOf(api).kind === 'absent', 'the absent state');
  });
});
