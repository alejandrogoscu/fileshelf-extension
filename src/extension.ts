import * as vscode from 'vscode';
import { registerCommands } from './extension/commands';
import { ShelfDecorationProvider } from './extension/decorations';
import { PersistentExpandedState } from './extension/expandedState';
import { registerLiveUpdates } from './extension/liveUpdates';
import { ShelfStore } from './extension/shelfStore';
import { isShelfEmpty, ShelfTreeProvider, type ExpandedState, type ShelfNode } from './extension/shelfTree';

export type FileShelfApi = {
  readonly store: ShelfStore;
  readonly tree: ShelfTreeProvider;
  readonly decorations: ShelfDecorationProvider;
  readonly view: vscode.TreeView<ShelfNode>;
};

export async function activate(context: vscode.ExtensionContext): Promise<FileShelfApi> {
  const store = await ShelfStore.create();
  // The tree needs the expanded state and the state needs the view, which needs the tree:
  // the tree asks through this indirection, filled in before VS Code first renders it.
  let expanded: ExpandedState = { has: () => false };
  const tree = new ShelfTreeProvider({ store, expanded: { has: (id) => expanded.has(id) } });
  const decorations = new ShelfDecorationProvider(store);
  const view = vscode.window.createTreeView('fileShelf.shelf', {
    treeDataProvider: tree,
    showCollapseAll: true,
    canSelectMany: true,
  });
  const persistentExpanded = new PersistentExpandedState({ memento: context.workspaceState, view });
  expanded = persistentExpanded;

  const updateEmptyContext = (): void => {
    void vscode.commands.executeCommand('setContext', 'fileShelf.empty', isShelfEmpty(store.folders));
  };
  updateEmptyContext();

  context.subscriptions.push(
    store,
    tree,
    view,
    persistentExpanded,
    decorations,
    vscode.window.registerFileDecorationProvider(decorations),
    store.onDidChange(() => {
      updateEmptyContext();
      tree.refresh();
    }),
    ...registerCommands({ store, tree, view }),
    ...registerLiveUpdates({ store, tree }),
  );
  return { store, tree, decorations, view };
}

export function deactivate(): void {}
