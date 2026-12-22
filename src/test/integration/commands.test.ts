import * as assert from 'node:assert';
import * as vscode from 'vscode';
import type { ShelfConfig } from '../../core/config';
import type { FileShelfApi } from '../../extension';
import { toShelfUri } from '../../extension/shelfUri';
import {
  configUri,
  deleteConfig,
  fixtureFolder,
  fixtureUri,
  getApi,
  labelOf,
  nodeAt,
  readConfigFile,
  settle,
  stateOf,
  waitFor,
  writeConfig,
} from './helpers';

function configOf(api: FileShelfApi): ShelfConfig {
  const state = stateOf(api);
  assert.ok(state.kind === 'ok', `expected a valid fileshelf.json, got ${state.kind}`);
  return state.config;
}

async function fileExists(uri: vscode.Uri): Promise<boolean> {
  try {
    await vscode.workspace.fs.stat(uri);
    return true;
  } catch {
    return false;
  }
}

/**
 * Runs a command that opens a quick pick and answers it with `answer`
 * (repeated until the command settles, since the pick opens asynchronously).
 */
async function answerQuickPick(run: Thenable<unknown>, answer: string): Promise<void> {
  let settled = false;
  const done = Promise.resolve(run).finally(() => {
    settled = true;
  });
  const start = Date.now();
  while (!settled) {
    if (Date.now() - start > 5000) throw new Error(`the quick pick never closed with ${answer}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
    if (!settled) await vscode.commands.executeCommand(answer);
  }
  await done;
}

suite('commands', () => {
  let api: FileShelfApi;

  suiteSetup(async () => {
    api = await getApi();
  });

  teardown(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('fileShelf.hideHidden');
    await deleteConfig(api);
  });

  test('every contributed command is registered', async () => {
    const registered = new Set(await vscode.commands.getCommands(true));
    const expected = [
      'fileShelf.addEntry',
      'fileShelf.hide',
      'fileShelf.removeEntry',
      'fileShelf.unhide',
      'fileShelf.setColor',
      'fileShelf.showHidden',
      'fileShelf.hideHidden',
      'fileShelf.openConfig',
      'fileShelf.hideByName',
      'fileShelf.stopHidingByName',
      'fileShelf.alwaysShow',
      'fileShelf.stopAlwaysShowing',
    ];
    assert.deepStrictEqual(
      expected.filter((id) => !registered.has(id)),
      [],
    );
  });

  test('addEntry creates fileshelf.json with the folder', async () => {
    const staging = fixtureUri('pipeline/staging');
    await vscode.commands.executeCommand('fileShelf.addEntry', staging, [staging]);
    assert.deepStrictEqual(configOf(api).entries, ['pipeline/staging']);
  });

  test('addEntry with several selected folders adds them all', async () => {
    const pipeline = fixtureUri('pipeline');
    const notes = fixtureUri('notas con espacios');
    await vscode.commands.executeCommand('fileShelf.addEntry', pipeline, [pipeline, notes]);
    assert.deepStrictEqual(configOf(api).entries, ['pipeline', 'notas con espacios']);
  });

  test('adding the same folder twice keeps a single entry', async () => {
    const pipeline = fixtureUri('pipeline');
    await vscode.commands.executeCommand('fileShelf.addEntry', pipeline, [pipeline]);
    const once = await readConfigFile();
    await vscode.commands.executeCommand('fileShelf.addEntry', pipeline, [pipeline]);
    assert.deepStrictEqual(configOf(api).entries, ['pipeline']);
    assert.strictEqual(await readConfigFile(), once);
  });

  test('addEntry refuses the workspace root, a missing path and anything outside the workspace', async () => {
    await writeConfig(api, { version: 1, entries: ['pipeline'] });
    const before = await readConfigFile();
    const outside = vscode.Uri.joinPath(fixtureFolder().uri, '..');
    const outsideFile = vscode.Uri.joinPath(fixtureFolder().uri, '..', '..', 'package.json');
    const missing = fixtureUri('pipeline/no-existe.py');
    for (const uri of [fixtureFolder().uri, outside, outsideFile, missing]) {
      await vscode.commands.executeCommand('fileShelf.addEntry', uri, [uri]);
    }
    assert.strictEqual(await readConfigFile(), before);
  });

  test('addEntry adds a file', async () => {
    const cli = fixtureUri('pipeline/cli.py');
    await vscode.commands.executeCommand('fileShelf.addEntry', cli, [cli]);
    assert.deepStrictEqual(configOf(api).entries, ['pipeline/cli.py']);
  });

  test('addEntry with folders and files selected together adds them all', async () => {
    const staging = fixtureUri('pipeline/staging');
    const notes = fixtureUri('notas con espacios/año #1.md');
    await vscode.commands.executeCommand('fileShelf.addEntry', staging, [staging, notes]);
    assert.deepStrictEqual(configOf(api).entries, ['pipeline/staging', 'notas con espacios/año #1.md']);
  });

  test('adding a folder absorbs the file and folder entries inside it', async () => {
    const cli = fixtureUri('pipeline/cli.py');
    const staging = fixtureUri('pipeline/staging');
    const pipeline = fixtureUri('pipeline');
    await vscode.commands.executeCommand('fileShelf.addEntry', cli, [cli, staging]);
    await vscode.commands.executeCommand('fileShelf.addEntry', pipeline, [pipeline]);
    assert.deepStrictEqual(configOf(api).entries, ['pipeline']);
  });

  test('adding something inside an entry writes nothing and reveals it inside the folder', async () => {
    await writeConfig(api, { version: 1, entries: ['pipeline'] });
    const before = await readConfigFile();
    const cli = fixtureUri('pipeline/cli.py');
    await vscode.commands.executeCommand('fileShelf.addEntry', cli, [cli]);
    assert.strictEqual(await readConfigFile(), before);
    const selected = api.view.selection[0];
    assert.ok(selected !== undefined && selected.kind === 'file', 'the file node should be selected');
    assert.strictEqual(selected.path, 'pipeline/cli.py');
    assert.strictEqual(selected.entry, 'pipeline');
  });

  test('adding something filtered inside an entry writes nothing', async () => {
    await writeConfig(api, { version: 1, entries: ['pipeline'] });
    const before = await readConfigFile();
    const init = fixtureUri('pipeline/__init__.py');
    await vscode.commands.executeCommand('fileShelf.addEntry', init, [init]);
    assert.strictEqual(await readConfigFile(), before);
  });

  test('adding something inside a hidden folder warns and writes nothing', async () => {
    await writeConfig(api, { version: 1, entries: ['pipeline'], hidden: ['pipeline/raw'] });
    const before = await readConfigFile();
    const store = fixtureUri('pipeline/raw/store.py');

    const warnings: string[] = [];
    const { showWarningMessage } = vscode.window;
    vscode.window.showWarningMessage = (message: string) => {
      warnings.push(message);
      return Promise.resolve(undefined);
    };
    try {
      await vscode.commands.executeCommand('fileShelf.addEntry', store, [store]);
    } finally {
      vscode.window.showWarningMessage = showWarningMessage;
    }

    assert.deepStrictEqual(warnings, [
      '"store.py" is already inside "pipeline" on the shelf, but it is filtered out or hidden there.',
    ]);
    assert.strictEqual(await readConfigFile(), before);
  });

  test('a folder and something inside it selected together leave only the folder, in either order', async () => {
    const cli = fixtureUri('pipeline/cli.py');
    const pipeline = fixtureUri('pipeline');
    await vscode.commands.executeCommand('fileShelf.addEntry', pipeline, [pipeline, cli]);
    assert.deepStrictEqual(configOf(api).entries, ['pipeline']);
    await deleteConfig(api);
    await vscode.commands.executeCommand('fileShelf.addEntry', cli, [cli, pipeline]);
    assert.deepStrictEqual(configOf(api).entries, ['pipeline']);
  });

  test('addEntry on the root without fileshelf.json creates nothing', async () => {
    const root = fixtureFolder().uri;
    await vscode.commands.executeCommand('fileShelf.addEntry', root, [root]);
    assert.strictEqual(await fileExists(configUri()), false);
  });

  test('hide and unhide a file node', async () => {
    await writeConfig(api, { version: 1, entries: ['pipeline'] });
    const hidden = await vscode.commands.executeCommand('fileShelf.hide', await nodeAt(api, 'pipeline', 'cli.py'));
    assert.deepStrictEqual(hidden, { kind: 'written' });
    assert.deepStrictEqual([...configOf(api).hidden], ['pipeline/cli.py']);

    await vscode.commands.executeCommand('fileShelf.showHidden');
    const shown = await vscode.commands.executeCommand('fileShelf.unhide', await nodeAt(api, 'pipeline', 'cli.py'));
    assert.deepStrictEqual(shown, { kind: 'written' });
    assert.deepStrictEqual([...configOf(api).hidden], []);
  });

  test('hide with several selected items hides them all in a single write, keeping comments', async () => {
    await writeConfig(api, '{\n  // my notes\n  "version": 1,\n  "entries": ["pipeline"]\n}\n');
    const cli = await nodeAt(api, 'pipeline', 'cli.py');
    const merge = await nodeAt(api, 'pipeline', 'staging', 'merge.py');
    const raw = await nodeAt(api, 'pipeline', 'raw');

    let writes = 0;
    const { update } = api.store;
    api.store.update = (args) => {
      writes += 1;
      return update.call(api.store, args);
    };
    try {
      const result = await vscode.commands.executeCommand('fileShelf.hide', cli, [cli, merge, raw]);
      assert.deepStrictEqual(result, { kind: 'written' });
    } finally {
      api.store.update = update;
    }

    assert.strictEqual(writes, 1);
    assert.deepStrictEqual([...configOf(api).hidden], ['pipeline/cli.py', 'pipeline/staging/merge.py', 'pipeline/raw']);
    assert.match(await readConfigFile(), /\/\/ my notes/);
  });

  test('hiding a folder together with what it contains writes only the folder', async () => {
    await writeConfig(api, { version: 1, entries: ['pipeline'] });
    const raw = await nodeAt(api, 'pipeline', 'raw');
    const store = await nodeAt(api, 'pipeline', 'raw', 'store.py');
    const cli = await nodeAt(api, 'pipeline', 'cli.py');
    await vscode.commands.executeCommand('fileShelf.hide', store, [store, raw, cli]);
    assert.deepStrictEqual([...configOf(api).hidden], ['pipeline/raw', 'pipeline/cli.py']);
  });

  test('hiding an entry node together with what it contains still hides the contents', async () => {
    // Only a key binding gets here: the menu offers no "Hide" on an entry.
    await writeConfig(api, { version: 1, entries: ['pipeline'] });
    const pipeline = await nodeAt(api, 'pipeline');
    const cli = await nodeAt(api, 'pipeline', 'cli.py');
    await vscode.commands.executeCommand('fileShelf.hide', pipeline, [pipeline, cli]);
    assert.deepStrictEqual([...configOf(api).hidden], ['pipeline', 'pipeline/cli.py']);
  });

  test('unhide with several selected items shows them all again', async () => {
    await writeConfig(api, {
      version: 1,
      entries: ['pipeline'],
      hidden: ['pipeline/cli.py', 'pipeline/raw', 'pipeline/staging'],
    });
    await vscode.commands.executeCommand('fileShelf.showHidden');
    const cli = await nodeAt(api, 'pipeline', 'cli.py');
    const raw = await nodeAt(api, 'pipeline', 'raw');
    await vscode.commands.executeCommand('fileShelf.unhide', raw, [cli, raw]);
    assert.deepStrictEqual([...configOf(api).hidden], ['pipeline/staging']);
  });

  test('without a list of selected items only the clicked one counts', async () => {
    // VS Code passes no list when the click falls outside the selection.
    await writeConfig(api, { version: 1, entries: ['pipeline'] });
    await vscode.commands.executeCommand('fileShelf.hide', await nodeAt(api, 'pipeline', 'cli.py'), undefined);
    assert.deepStrictEqual([...configOf(api).hidden], ['pipeline/cli.py']);
  });

  test('repeated and invalid items in the selection are ignored', async () => {
    await writeConfig(api, { version: 1, entries: ['pipeline'] });
    const cli = await nodeAt(api, 'pipeline', 'cli.py');
    const raw = await nodeAt(api, 'pipeline', 'raw');
    await vscode.commands.executeCommand('fileShelf.hide', cli, [cli, { kind: 'file', path: '../x' }, raw, cli]);
    assert.deepStrictEqual([...configOf(api).hidden], ['pipeline/cli.py', 'pipeline/raw']);
  });

  test('setColor asks once and colors every selected item', async () => {
    await writeConfig(api, { version: 1, entries: ['pipeline'], colors: { 'pipeline/raw': 'blue' } });
    const raw = await nodeAt(api, 'pipeline', 'raw');
    const staging = await nodeAt(api, 'pipeline', 'staging');
    await answerQuickPick(
      vscode.commands.executeCommand('fileShelf.setColor', raw, [raw, staging]),
      'workbench.action.acceptSelectedQuickOpenItem',
    );
    assert.deepStrictEqual(Object.fromEntries(configOf(api).colors), {
      'pipeline/raw': 'red',
      'pipeline/staging': 'red',
    });
  });

  test('several items can be selected in the view, and a command without arguments acts on all of them', async () => {
    // File entries: "select all" would also take the children of an expanded folder.
    await writeConfig(api, { version: 1, entries: ['pipeline/cli.py', 'notas con espacios/año #1.md'] });
    await settle(); // A late refresh would drop the selection.
    await api.view.reveal(await nodeAt(api, 'cli.py'), { select: true, focus: true });
    await vscode.commands.executeCommand('list.selectAll');
    await waitFor(() => api.view.selection.length === 2, 'both entries to be selected');
    await vscode.commands.executeCommand('fileShelf.removeEntry');
    assert.deepStrictEqual(configOf(api).entries, []);
  });

  test('hideByName filters that name in the project, once', async () => {
    await writeConfig(api, { version: 1, entries: ['pipeline'] });
    const result = await vscode.commands.executeCommand('fileShelf.hideByName', await nodeAt(api, 'pipeline', 'cli.py'));
    assert.deepStrictEqual(result, { kind: 'written' });
    assert.deepStrictEqual(configOf(api).exclude, ['**/cli.py']);

    const before = await readConfigFile();
    await vscode.commands.executeCommand('fileShelf.showHidden');
    const again = await vscode.commands.executeCommand('fileShelf.hideByName', await nodeAt(api, 'pipeline', 'cli.py'));
    assert.deepStrictEqual(again, { kind: 'unchanged' });
    assert.strictEqual(await readConfigFile(), before);
  });

  test('stopHidingByName removes only that name pattern', async () => {
    await writeConfig(api, { version: 1, entries: ['pipeline'], exclude: ['**/merge.py', '**/cli.py'] });
    await vscode.commands.executeCommand('fileShelf.showHidden');
    await vscode.commands.executeCommand('fileShelf.stopHidingByName', await nodeAt(api, 'pipeline', 'cli.py'));
    assert.deepStrictEqual(configOf(api).exclude, ['**/merge.py']);
  });

  test('alwaysShow and stopAlwaysShowing a filtered file', async () => {
    await writeConfig(api, { version: 1, entries: ['pipeline'] });
    await vscode.commands.executeCommand('fileShelf.showHidden');
    await vscode.commands.executeCommand('fileShelf.alwaysShow', await nodeAt(api, 'pipeline', '__init__.py'));
    assert.deepStrictEqual([...configOf(api).shown], ['pipeline/__init__.py']);

    await vscode.commands.executeCommand('fileShelf.hideHidden');
    const init = await nodeAt(api, 'pipeline', '__init__.py');
    assert.strictEqual(api.tree.getTreeItem(init).contextValue, 'file.shown');

    await vscode.commands.executeCommand('fileShelf.stopAlwaysShowing', init);
    assert.deepStrictEqual([...configOf(api).shown], []);
  });

  test('unhide on something inside a hidden folder brings the whole folder back', async () => {
    await writeConfig(api, {
      version: 1,
      entries: ['pipeline'],
      hidden: ['pipeline', 'pipeline/raw', 'pipeline/cli.py'],
    });
    await vscode.commands.executeCommand('fileShelf.showHidden');
    const store = await nodeAt(api, 'pipeline', 'raw', 'store.py');
    const init = await nodeAt(api, 'pipeline', 'raw', '__init__.py');
    const result = await vscode.commands.executeCommand('fileShelf.unhide', store, [store, init]);
    assert.deepStrictEqual(result, { kind: 'written' });
    assert.deepStrictEqual([...configOf(api).hidden], ['pipeline', 'pipeline/cli.py']);
    const back = api.tree.getTreeItem(await nodeAt(api, 'pipeline', 'raw', 'store.py'));
    assert.strictEqual(back.contextValue, 'file');
  });

  test('a color saved inside a folder comes back after hiding and showing it', async () => {
    await writeConfig(api, { version: 1, entries: ['pipeline'], colors: { 'pipeline/raw/store.py': 'red' } });
    const store = toShelfUri(fixtureUri('pipeline/raw/store.py'));
    const colorOfStore = async (): Promise<string | undefined> =>
      (await api.decorations.provideFileDecoration(store))?.color?.id;

    await vscode.commands.executeCommand('fileShelf.hide', await nodeAt(api, 'pipeline', 'raw'));
    await vscode.commands.executeCommand('fileShelf.showHidden');
    assert.strictEqual(await colorOfStore(), 'disabledForeground');

    await vscode.commands.executeCommand('fileShelf.unhide', await nodeAt(api, 'pipeline', 'raw', 'store.py'));
    assert.strictEqual(await colorOfStore(), 'fileShelf.color.red');
    assert.deepStrictEqual(Object.fromEntries(configOf(api).colors), { 'pipeline/raw/store.py': 'red' });
  });

  test('alwaysShow on something inside a filtered folder brings the folder back', async () => {
    await writeConfig(api, { version: 1, entries: ['pipeline'], exclude: ['**/staging'] });
    await vscode.commands.executeCommand('fileShelf.showHidden');
    await vscode.commands.executeCommand('fileShelf.alwaysShow', await nodeAt(api, 'pipeline', 'staging', 'merge.py'));
    assert.deepStrictEqual([...configOf(api).shown], ['pipeline/staging']);
  });

  test('hide still hides something that always shows', async () => {
    await writeConfig(api, { version: 1, entries: ['pipeline'], shown: ['pipeline/__init__.py'] });
    await vscode.commands.executeCommand('fileShelf.hide', await nodeAt(api, 'pipeline', '__init__.py'));
    assert.deepStrictEqual([...configOf(api).hidden], ['pipeline/__init__.py']);
    const pipeline = await nodeAt(api, 'pipeline');
    const names = (await api.tree.getChildren(pipeline)).map((node) => labelOf(api.tree.getTreeItem(node)));
    assert.ok(!names.includes('__init__.py'));
  });

  test('removeEntry drops the entry and keeps its colors', async () => {
    await writeConfig(api, { version: 1, entries: ['pipeline'], colors: { pipeline: 'blue' } });
    await vscode.commands.executeCommand('fileShelf.removeEntry', await nodeAt(api, 'pipeline'));
    const config = configOf(api);
    assert.deepStrictEqual(config.entries, []);
    assert.deepStrictEqual(Object.fromEntries(config.colors), { pipeline: 'blue' });
  });

  test('a comment written by hand survives hide', async () => {
    await writeConfig(
      api,
      '{\n  // my notes\n  "version": 1,\n  "entries": ["pipeline"] // the pipeline\n}\n',
    );
    await vscode.commands.executeCommand('fileShelf.hide', await nodeAt(api, 'pipeline', 'staging'));
    const text = await readConfigFile();
    assert.match(text, /\/\/ my notes/);
    assert.match(text, /\/\/ the pipeline/);
    assert.deepStrictEqual([...configOf(api).hidden], ['pipeline/staging']);
  });

  test('setColor writes the picked color', async () => {
    await writeConfig(api, { version: 1, entries: ['pipeline'] });
    const staging = await nodeAt(api, 'pipeline', 'staging');
    // The first item of the pick is Red.
    await answerQuickPick(
      vscode.commands.executeCommand('fileShelf.setColor', staging),
      'workbench.action.acceptSelectedQuickOpenItem',
    );
    assert.deepStrictEqual(Object.fromEntries(configOf(api).colors), { 'pipeline/staging': 'red' });
  });

  test('setColor works on a file entry', async () => {
    await writeConfig(api, { version: 1, entries: ['pipeline/cli.py'] });
    await answerQuickPick(
      vscode.commands.executeCommand('fileShelf.setColor', await nodeAt(api, 'cli.py')),
      'workbench.action.acceptSelectedQuickOpenItem',
    );
    assert.deepStrictEqual(Object.fromEntries(configOf(api).colors), { 'pipeline/cli.py': 'red' });
  });

  test('cancelling setColor writes nothing', async () => {
    await writeConfig(api, { version: 1, entries: ['pipeline'], colors: { pipeline: 'blue' } });
    const before = await readConfigFile();
    await answerQuickPick(
      vscode.commands.executeCommand('fileShelf.setColor', await nodeAt(api, 'pipeline')),
      'workbench.action.closeQuickOpen',
    );
    assert.strictEqual(await readConfigFile(), before);
  });

  test('showHidden and hideHidden toggle the store', async () => {
    await vscode.commands.executeCommand('fileShelf.showHidden');
    assert.strictEqual(api.store.showHidden, true);
    await vscode.commands.executeCommand('fileShelf.hideHidden');
    assert.strictEqual(api.store.showHidden, false);
  });

  test('openConfig opens fileshelf.json', async () => {
    await writeConfig(api, { version: 1, entries: ['pipeline'] });
    await vscode.commands.executeCommand('fileShelf.openConfig');
    assert.strictEqual(vscode.window.activeTextEditor?.document.uri.toString(), configUri().toString());
  });

  test('openConfig without fileshelf.json opens nothing', async () => {
    await vscode.commands.executeCommand('fileShelf.openConfig');
    assert.strictEqual(vscode.window.activeTextEditor, undefined);
  });
});
