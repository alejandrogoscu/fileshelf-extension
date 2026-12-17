import * as vscode from 'vscode';
import { CONFIG_RELATIVE_PATH, type ShelfConfig } from '../core/config';
import { renamePath } from '../core/edits';
import { isSameOrDescendant, parentOf, type RelPath } from '../core/paths';
import { createBatcher } from './batch';
import type { ShelfStore } from './shelfStore';
import { nodeId, type ShelfNode, type ShelfTreeProvider } from './shelfTree';
import { relPathOf } from './shelfUri';

/** At most one tree update per window, however many events a `git checkout` fires. */
const BATCH_DELAY_MS = 200;

type Located = { readonly folder: vscode.WorkspaceFolder; readonly path: RelPath };

const sameFolder = (a: vscode.WorkspaceFolder, b: vscode.WorkspaceFolder): boolean =>
  a.uri.toString() === b.uri.toString();

/** Does the shelf say anything (entry, hidden, color) about `path` or below it? */
function mentions(config: ShelfConfig, path: RelPath): boolean {
  const under = (candidate: RelPath): boolean => isSameOrDescendant({ path: candidate, ancestor: path });
  return config.entries.some(under) || [...config.hidden].some(under) || [...config.colors.keys()].some(under);
}

/**
 * Keeps the shelf in step with the disk: refreshes the folders whose content
 * changed, and rewrites fileshelf.json when VS Code renames or moves something
 * it mentions, so colors and hidden items follow.
 */
export function registerLiveUpdates(args: { store: ShelfStore; tree: ShelfTreeProvider }): vscode.Disposable[] {
  const { store, tree } = args;

  const configOf = (folder: vscode.WorkspaceFolder): ShelfConfig | undefined => {
    const shelf = store.folders.find((candidate) => sameFolder(candidate.folder, folder));
    return shelf?.state.kind === 'ok' ? shelf.state.config : undefined;
  };

  const refreshChanged = (changed: readonly Located[]): void => {
    // A created or deleted entry (or one of its ancestors) changes the roots: refresh everything.
    const touchesEntry = changed.some(({ folder, path }) =>
      (configOf(folder)?.entries ?? []).some((entry) => isSameOrDescendant({ path: entry, ancestor: path })),
    );
    if (touchesEntry) {
      tree.refresh();
      return;
    }
    // Otherwise only the folders shown on the shelf that hold a changed path; the rest is not on screen.
    const nodes = new Map<string, ShelfNode>();
    for (const { folder, path } of changed) {
      const parent = parentOf(path);
      if (parent === undefined) continue;
      for (const node of tree.findNodes({ folder, path: parent })) {
        if (node.kind !== 'file') nodes.set(nodeId(node), node);
      }
    }
    tree.refresh([...nodes.values()]);
  };

  const batcher = createBatcher<Located>({ delayMs: BATCH_DELAY_MS, flush: refreshChanged });
  const onDiskEvent = (uri: vscode.Uri): void => {
    const located = relPathOf(uri);
    if (located !== undefined) batcher.push(located);
  };

  // A plain glob covers every workspace folder, including ones added later.
  const watcher = vscode.workspace.createFileSystemWatcher('**/*', false, true, false);

  const onRename = (event: vscode.FileRenameEvent): void => {
    for (const { oldUri, newUri } of event.files) {
      const from = relPathOf(oldUri);
      const to = relPathOf(newUri);
      // Moves between workspace folders are not followed: the entry shows as "not found".
      if (from === undefined || to === undefined || !sameFolder(from.folder, to.folder)) continue;
      if (from.path === CONFIG_RELATIVE_PATH || to.path === CONFIG_RELATIVE_PATH) continue;
      const config = configOf(from.folder);
      // Nothing to carry over (or no valid shelf): do not touch the file, nor warn about it.
      if (config === undefined || !mentions(config, from.path)) continue;
      void store.update({
        folder: from.folder,
        op: (text) => (text === undefined ? undefined : renamePath({ text, from: from.path, to: to.path })),
      });
    }
  };

  return [
    watcher,
    watcher.onDidCreate(onDiskEvent),
    watcher.onDidDelete(onDiskEvent),
    vscode.workspace.onDidRenameFiles(onRename),
    { dispose: () => batcher.dispose() },
  ];
}
