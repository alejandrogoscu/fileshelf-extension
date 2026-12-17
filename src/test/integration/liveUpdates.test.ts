import * as assert from 'node:assert';
import * as vscode from 'vscode';
import { rel } from '../../core/testHelpers';
import type { FileShelfApi } from '../../extension';
import { PersistentExpandedState } from '../../extension/expandedState';
import { nodeId, type ShelfNode } from '../../extension/shelfTree';
import {
  deleteConfig,
  fixtureUri,
  getApi,
  labelOf,
  nodeAt,
  readConfigFile,
  stateOf,
  waitFor,
  writeConfig,
} from './helpers';

type TreeChange = ShelfNode | ShelfNode[] | undefined;

async function exists(uri: vscode.Uri): Promise<boolean> {
  try {
    await vscode.workspace.fs.stat(uri);
    return true;
  } catch {
    return false;
  }
}

async function removeIfPresent(uri: vscode.Uri): Promise<void> {
  if (await exists(uri)) await vscode.workspace.fs.delete(uri, { recursive: true });
}

/** Storage kept in memory, like `workspaceState` across a reload. */
class MemoryMemento {
  private readonly values = new Map<string, unknown>();
  get(key: string): unknown {
    return this.values.get(key);
  }
  update(key: string, value: unknown): Thenable<void> {
    this.values.set(key, value);
    return Promise.resolve();
  }
}

suite('live updates', () => {
  let api: FileShelfApi;
  let changes: TreeChange[];
  let listener: vscode.Disposable;

  /** Did the tree ask VS Code to refresh `node` itself (not everything) since the last reset? */
  const refreshed = (node: ShelfNode): boolean =>
    changes.some(
      (change) =>
        change !== undefined &&
        (Array.isArray(change) ? change : [change]).some((changed) => nodeId(changed) === nodeId(node)),
    );

  /** The file watcher reports a write a few hundred ms late; let that noise pass before listening. */
  const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 400));

  const childLabels = async (node: ShelfNode): Promise<string[]> =>
    (await api.tree.getChildren(node)).map((child) => labelOf(api.tree.getTreeItem(child)));

  suiteSetup(async () => {
    api = await getApi();
  });

  setup(() => {
    changes = [];
    listener = api.tree.onDidChangeTreeData((change) => changes.push(change));
  });

  teardown(async () => {
    listener.dispose();
    await removeIfPresent(fixtureUri('pipeline/staging/validate.py'));
    await removeIfPresent(fixtureUri('nueva'));
    await removeIfPresent(fixtureUri('nueva.md'));
    await deleteConfig(api);
  });

  test('a file created or deleted on disk refreshes its folder', async () => {
    await writeConfig(api, { version: 1, entries: ['pipeline'] });
    const staging = await nodeAt(api, 'pipeline', 'staging');
    await settle();
    changes = [];

    const file = fixtureUri('pipeline/staging/validate.py');
    await vscode.workspace.fs.writeFile(file, new TextEncoder().encode('# new\n'));
    await waitFor(() => refreshed(staging), 'staging to refresh after the create', 2000);
    assert.ok((await childLabels(staging)).includes('validate.py'));

    changes = [];
    await vscode.workspace.fs.delete(file);
    await waitFor(() => refreshed(staging), 'staging to refresh after the delete', 2000);
    assert.ok(!(await childLabels(staging)).includes('validate.py'));
  });

  test('creating the folder of a missing entry refreshes the whole shelf', async () => {
    await writeConfig(api, { version: 1, entries: ['nueva'] });
    const [before] = await api.tree.getChildren();
    assert.ok(before?.kind === 'entry' && before.target === 'missing');
    await settle();
    changes = [];

    await vscode.workspace.fs.createDirectory(fixtureUri('nueva'));
    await waitFor(() => changes.includes(undefined), 'a full refresh', 2000);
    const [after] = await api.tree.getChildren();
    assert.ok(after?.kind === 'entry' && after.target === 'folder');
  });

  test('creating and deleting the file of a file entry refreshes the whole shelf', async () => {
    await writeConfig(api, { version: 1, entries: ['nueva.md'] });
    const [before] = await api.tree.getChildren();
    assert.ok(before?.kind === 'entry' && before.target === 'missing');
    await settle();
    changes = [];

    const file = fixtureUri('nueva.md');
    await vscode.workspace.fs.writeFile(file, new TextEncoder().encode('# new\n'));
    await waitFor(() => changes.includes(undefined), 'a full refresh after the create', 2000);
    const [created] = await api.tree.getChildren();
    assert.ok(created?.kind === 'entry' && created.target === 'file');

    await settle();
    changes = [];
    await vscode.workspace.fs.delete(file);
    await waitFor(() => changes.includes(undefined), 'a full refresh after the delete', 2000);
    const [deleted] = await api.tree.getChildren();
    assert.ok(deleted?.kind === 'entry' && deleted.target === 'missing');
  });

  test('renaming a folder in VS Code carries its color along', async () => {
    await writeConfig(api, { version: 1, entries: ['pipeline'], colors: { 'pipeline/staging': 'green' } });
    const from = fixtureUri('pipeline/staging');
    const to = fixtureUri('pipeline/stage2');
    const rename = async (source: vscode.Uri, target: vscode.Uri): Promise<void> => {
      const edit = new vscode.WorkspaceEdit();
      edit.renameFile(source, target);
      assert.strictEqual(await vscode.workspace.applyEdit(edit), true);
    };

    await rename(from, to);
    try {
      await waitFor(() => {
        const state = stateOf(api);
        return state.kind === 'ok' && state.config.colors.get(rel('pipeline/stage2')) === 'green';
      }, 'the color to follow the rename');
      assert.match(await readConfigFile(), /"pipeline\/stage2": "green"/);
      assert.doesNotMatch(await readConfigFile(), /"pipeline\/staging"/);
    } finally {
      // Leave the fixture as it was, and let the store follow the rename back before the teardown deletes the file.
      if (await exists(to)) {
        await rename(to, from);
        await waitFor(() => {
          const state = stateOf(api);
          return state.kind === 'ok' && state.config.colors.get(rel('pipeline/staging')) === 'green';
        }, 'the color to follow the rename back');
      }
    }
  });

  test('renaming a file entry in VS Code rewrites the entry', async () => {
    await writeConfig(api, { version: 1, entries: ['pipeline/cli.py'] });
    const from = fixtureUri('pipeline/cli.py');
    const to = fixtureUri('pipeline/main.py');
    const rename = async (source: vscode.Uri, target: vscode.Uri): Promise<void> => {
      const edit = new vscode.WorkspaceEdit();
      edit.renameFile(source, target);
      assert.strictEqual(await vscode.workspace.applyEdit(edit), true);
    };

    await rename(from, to);
    try {
      await waitFor(() => {
        const state = stateOf(api);
        return state.kind === 'ok' && state.config.entries.includes(rel('pipeline/main.py'));
      }, 'the entry to follow the rename');
    } finally {
      if (await exists(to)) {
        await rename(to, from);
        await waitFor(() => {
          const state = stateOf(api);
          return state.kind === 'ok' && state.config.entries.includes(rel('pipeline/cli.py'));
        }, 'the entry to follow the rename back');
      }
    }
  });

  test('a rename with no fileshelf.json creates nothing', async () => {
    const from = fixtureUri('pipeline/staging');
    const to = fixtureUri('pipeline/stage2');
    const edit = new vscode.WorkspaceEdit();
    edit.renameFile(from, to);
    assert.strictEqual(await vscode.workspace.applyEdit(edit), true);
    try {
      await new Promise((resolve) => setTimeout(resolve, 300));
      assert.strictEqual(stateOf(api).kind, 'absent');
    } finally {
      const back = new vscode.WorkspaceEdit();
      back.renameFile(to, from);
      await vscode.workspace.applyEdit(back);
    }
  });
});

suite('PersistentExpandedState', () => {
  test('remembers expanded folders across instances, and forgets collapsed ones', () => {
    const memento = new MemoryMemento();
    const expand = new vscode.EventEmitter<vscode.TreeViewExpansionEvent<ShelfNode>>();
    const collapse = new vscode.EventEmitter<vscode.TreeViewExpansionEvent<ShelfNode>>();
    const view = { onDidExpandElement: expand.event, onDidCollapseElement: collapse.event };
    const folder = vscode.workspace.workspaceFolders?.[0];
    assert.ok(folder);
    const node: ShelfNode = { kind: 'dir', folder, entry: rel('pipeline'), path: rel('pipeline/staging'), hiddenShown: false };

    const first = new PersistentExpandedState({ memento, view });
    assert.strictEqual(first.has(nodeId(node)), false);
    expand.fire({ element: node });
    assert.strictEqual(first.has(nodeId(node)), true);
    first.dispose();

    const second = new PersistentExpandedState({ memento, view });
    assert.strictEqual(second.has(nodeId(node)), true, 'a new instance (a reload) remembers it');
    collapse.fire({ element: node });
    assert.strictEqual(second.has(nodeId(node)), false);
    assert.deepStrictEqual(memento.get('fileShelf.expanded'), []);
    second.dispose();
  });

  test('ignores a stored value of the wrong shape', () => {
    const memento = new MemoryMemento();
    void memento.update('fileShelf.expanded', { not: 'a list' });
    const expand = new vscode.EventEmitter<vscode.TreeViewExpansionEvent<ShelfNode>>();
    const state = new PersistentExpandedState({
      memento,
      view: { onDidExpandElement: expand.event, onDidCollapseElement: expand.event },
    });
    assert.strictEqual(state.has('anything'), false);
    state.dispose();
  });
});
