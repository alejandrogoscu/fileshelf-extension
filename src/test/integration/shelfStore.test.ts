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

  test('files.exclude and fileShelf.exclude from the settings are filters', () => {
    const shelf = api.store.folders[0];
    assert.ok(shelf);
    assert.strictEqual(shelf.isFiltered(rel('pipeline/__init__.py')), true);
    assert.strictEqual(shelf.isFiltered(rel('pipeline/scratch.tmp')), true);
    assert.strictEqual(shelf.isFiltered(rel('pipeline/cli.py')), false);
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
