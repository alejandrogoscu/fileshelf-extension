import * as vscode from 'vscode';
import { registerCommands } from './extension/commands';
import { ShelfDecorationProvider } from './extension/decorations';
import { ShelfStore } from './extension/shelfStore';
import { isShelfEmpty, ShelfTreeProvider } from './extension/shelfTree';

export type FileShelfApi = {
  readonly store: ShelfStore;
  readonly tree: ShelfTreeProvider;
  readonly decorations: ShelfDecorationProvider;
};

export async function activate(context: vscode.ExtensionContext): Promise<FileShelfApi> {
  const store = await ShelfStore.create();
  const tree = new ShelfTreeProvider({ store, expanded: { has: () => false } });
  const decorations = new ShelfDecorationProvider(store);
  const view = vscode.window.createTreeView('fileShelf.shelf', { treeDataProvider: tree, showCollapseAll: true });

  const updateEmptyContext = (): void => {
    void vscode.commands.executeCommand('setContext', 'fileShelf.empty', isShelfEmpty(store.folders));
  };
  updateEmptyContext();

  context.subscriptions.push(
    store,
    tree,
    view,
    decorations,
    vscode.window.registerFileDecorationProvider(decorations),
    store.onDidChange(() => {
      updateEmptyContext();
      tree.refresh();
    }),
    ...registerCommands({ store, tree, view }),
  );
  return { store, tree, decorations };
}

export function deactivate(): void {}
