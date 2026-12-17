import * as vscode from 'vscode';
import { basename, childOf, parentOf, type RelPath } from '../core/paths';
import { entryLabels, sortChildren } from '../core/presentation';
import { classify, type Visibility } from '../core/visibility';
import { configUriOf, type FolderShelf, type ShelfStore } from './shelfStore';
import { toShelfUri } from './shelfUri';

type PathNode = Exclude<ShelfNode, { kind: 'invalid' }>;

/** What an entry's path is on disk right now. */
export type EntryTarget = 'folder' | 'file' | 'missing';

export type ShelfNode =
  | { kind: 'entry'; folder: vscode.WorkspaceFolder; path: RelPath; target: EntryTarget }
  | { kind: 'dir'; folder: vscode.WorkspaceFolder; entry: RelPath; path: RelPath; hiddenShown: boolean }
  | { kind: 'file'; folder: vscode.WorkspaceFolder; entry: RelPath; path: RelPath; hiddenShown: boolean }
  | { kind: 'invalid'; folder: vscode.WorkspaceFolder; reason: string };

/** Which folders are expanded, by node id. Task 10 brings the persistent implementation. */
export type ExpandedState = { has(id: string): boolean };

/** Stable across sessions: derived from the folder, the entry and the path. */
export function nodeId(node: ShelfNode): string {
  const folder = node.folder.uri.toString();
  switch (node.kind) {
    case 'invalid':
      return `invalid|${folder}`;
    case 'entry':
      return `${folder}|${node.path}|${node.path}`;
    case 'dir':
    case 'file':
      return `${folder}|${node.entry}|${node.path}`;
    default: {
      const exhaustive: never = node;
      return exhaustive;
    }
  }
}

/** True when no folder has entries or an invalid fileshelf.json: the welcome message shows. */
export function isShelfEmpty(folders: readonly FolderShelf[]): boolean {
  return folders.every(({ state }) => state.kind === 'absent' || (state.kind === 'ok' && state.config.entries.length === 0));
}

export function fileUriOf(args: { folder: vscode.WorkspaceFolder; path: RelPath }): vscode.Uri {
  return vscode.Uri.joinPath(args.folder.uri, ...args.path.split('/'));
}

const sameFolder = (a: vscode.WorkspaceFolder, b: vscode.WorkspaceFolder): boolean =>
  a.uri.toString() === b.uri.toString();

const ROOT_ID = '';

export class ShelfTreeProvider implements vscode.TreeDataProvider<ShelfNode>, vscode.Disposable {
  private readonly store: ShelfStore;
  private readonly expanded: ExpandedState;
  private readonly changeEmitter = new vscode.EventEmitter<ShelfNode | ShelfNode[] | undefined>();
  /** Last instance handed to VS Code for each id: VS Code matches refreshed elements by identity. */
  private readonly delivered = new Map<string, ShelfNode>();
  private readonly childIds = new Map<string, readonly string[]>();
  private labels = new Map<string, { label: string; description?: string }>();

  readonly onDidChangeTreeData: vscode.Event<ShelfNode | ShelfNode[] | undefined> = this.changeEmitter.event;

  constructor(args: { store: ShelfStore; expanded: ExpandedState }) {
    this.store = args.store;
    this.expanded = args.expanded;
  }

  async getChildren(node?: ShelfNode): Promise<ShelfNode[]> {
    const children = node === undefined ? await this.rootNodes() : await this.childNodes(node);
    this.remember(node === undefined ? ROOT_ID : nodeId(node), children);
    return children;
  }

  getTreeItem(node: ShelfNode): vscode.TreeItem {
    const id = nodeId(node);
    switch (node.kind) {
      case 'invalid': {
        const item = new vscode.TreeItem(vscode.l10n.t('fileshelf.json is not valid'));
        const configUri = configUriOf(node.folder);
        item.id = id;
        item.description = node.reason;
        item.iconPath = new vscode.ThemeIcon('error');
        item.contextValue = 'invalid';
        item.command = { command: 'vscode.open', title: '', arguments: [configUri] };
        return item;
      }
      case 'entry': {
        const { label, description } = this.labels.get(id) ?? { label: basename(node.path) };
        if (node.target === 'missing') {
          const item = new vscode.TreeItem(label, vscode.TreeItemCollapsibleState.None);
          item.id = id;
          item.description = [description, vscode.l10n.t('not found')].filter(Boolean).join(' · ');
          item.iconPath = new vscode.ThemeIcon('warning');
          item.contextValue = 'entry.missing';
          return item;
        }
        if (node.target === 'file') {
          const item = this.fileItem({ id, label, node });
          if (description !== undefined) item.description = description;
          item.contextValue = 'entry.file';
          return item;
        }
        const item = this.folderItem({ id, label, node });
        if (description !== undefined) item.description = description;
        item.contextValue = 'entry';
        return item;
      }
      case 'dir': {
        const item = this.folderItem({ id, label: basename(node.path), node });
        item.contextValue = node.hiddenShown ? 'dir.hidden' : 'dir';
        return item;
      }
      case 'file': {
        const item = this.fileItem({ id, label: basename(node.path), node });
        item.contextValue = node.hiddenShown ? 'file.hidden' : 'file';
        return item;
      }
      default: {
        const exhaustive: never = node;
        return exhaustive;
      }
    }
  }

  getParent(node: ShelfNode): ShelfNode | undefined {
    if (node.kind === 'entry' || node.kind === 'invalid') return undefined;
    const { folder, entry } = node;
    const parent = parentOf(node.path);
    if (parent === undefined || parent === entry) {
      const candidate: ShelfNode = { kind: 'entry', folder, path: entry, target: 'folder' };
      return this.delivered.get(nodeId(candidate)) ?? candidate;
    }
    const candidate: ShelfNode = {
      kind: 'dir',
      folder,
      entry,
      path: parent,
      hiddenShown: this.visibilityOf({ folder, path: parent }) === 'hiddenShown',
    };
    return this.delivered.get(nodeId(candidate)) ?? candidate;
  }

  /** Without nodes: full refresh. */
  refresh(nodes?: readonly ShelfNode[]): void {
    if (nodes === undefined) this.changeEmitter.fire(undefined);
    else if (nodes.length > 0) this.changeEmitter.fire([...nodes]);
  }

  /** Delivered nodes with that path; several when entries are nested. */
  findNodes(args: { folder: vscode.WorkspaceFolder; path: RelPath }): ShelfNode[] {
    return [...this.delivered.values()].filter(
      (node) => node.kind !== 'invalid' && node.path === args.path && sameFolder(node.folder, args.folder),
    );
  }

  dispose(): void {
    this.changeEmitter.dispose();
  }

  private folderItem(args: { id: string; label: string; node: PathNode }): vscode.TreeItem {
    const { id, label, node } = args;
    const state = this.expanded.has(id)
      ? vscode.TreeItemCollapsibleState.Expanded
      : vscode.TreeItemCollapsibleState.Collapsed;
    const item = new vscode.TreeItem(label, state);
    item.id = id;
    item.resourceUri = toShelfUri(fileUriOf(node));
    item.iconPath = vscode.ThemeIcon.Folder;
    return item;
  }

  /** Opens with one click, like in the Explorer. */
  private fileItem(args: { id: string; label: string; node: PathNode }): vscode.TreeItem {
    const { id, label, node } = args;
    const fileUri = fileUriOf(node);
    const item = new vscode.TreeItem(label, vscode.TreeItemCollapsibleState.None);
    item.id = id;
    item.resourceUri = toShelfUri(fileUri);
    item.iconPath = vscode.ThemeIcon.File;
    item.command = { command: 'vscode.open', title: '', arguments: [fileUri] };
    return item;
  }

  private async rootNodes(): Promise<ShelfNode[]> {
    const shelves = this.store.folders;
    const perFolder = await Promise.all(
      shelves.map(async ({ folder, state }): Promise<ShelfNode[]> => {
        if (state.kind === 'invalid') return [{ kind: 'invalid', folder, reason: state.reason }];
        if (state.kind === 'absent') return [];
        return Promise.all(
          state.config.entries.map(
            async (path): Promise<ShelfNode> => ({
              kind: 'entry',
              folder,
              path,
              target: await entryTarget(fileUriOf({ folder, path })),
            }),
          ),
        );
      }),
    );
    const roots = perFolder.flat();

    const multiRoot = shelves.length > 1;
    this.labels = entryLabels(
      roots.flatMap((node) =>
        node.kind === 'entry'
          ? [{ key: nodeId(node), path: node.path, ...(multiRoot ? { rootName: node.folder.name } : {}) }]
          : [],
      ),
    );
    return roots;
  }

  private async childNodes(node: ShelfNode): Promise<ShelfNode[]> {
    if (node.kind === 'invalid' || node.kind === 'file') return [];
    if (node.kind === 'entry' && node.target !== 'folder') return [];
    const { folder } = node;
    const entry = node.kind === 'entry' ? node.path : node.entry;

    let listing: [string, vscode.FileType][];
    try {
      listing = await vscode.workspace.fs.readDirectory(fileUriOf(node));
    } catch {
      return []; // Deleted or unreadable meanwhile: nothing to show.
    }

    const visible = listing.flatMap(([name, type]) => {
      // A name that cannot form a RelPath (for example one containing `\`) is skipped.
      const path = childOf({ parent: node.path, name });
      if (path === undefined) return [];
      const visibility = this.visibilityOf({ folder, path });
      if (visibility === 'notShown') return [];
      // A symbolic link to a folder counts as a folder: loading is lazy, so a loop never runs away.
      const isDir = (type & vscode.FileType.Directory) !== 0;
      return [{ name, isDirectory: isDir, path, hiddenShown: visibility === 'hiddenShown' }];
    });

    return sortChildren(visible).map(
      ({ isDirectory, path, hiddenShown }): ShelfNode =>
        isDirectory
          ? { kind: 'dir', folder, entry, path, hiddenShown }
          : { kind: 'file', folder, entry, path, hiddenShown },
    );
  }

  private visibilityOf(args: { folder: vscode.WorkspaceFolder; path: RelPath }): Visibility {
    const shelf = this.store.folders.find((candidate) => sameFolder(candidate.folder, args.folder));
    if (shelf === undefined || shelf.state.kind !== 'ok') return 'notShown';
    return classify({
      path: args.path,
      isFiltered: shelf.isFiltered,
      hidden: shelf.state.config.hidden,
      showHidden: this.store.showHidden,
    });
  }

  /** Replaces the remembered children of a parent with the ones just delivered. */
  private remember(parentId: string, children: readonly ShelfNode[]): void {
    for (const id of this.childIds.get(parentId) ?? []) this.delivered.delete(id);
    for (const child of children) this.delivered.set(nodeId(child), child);
    this.childIds.set(parentId, children.map(nodeId));
  }
}

/** A symbolic link counts as what it points to; anything unreadable is missing. */
async function entryTarget(uri: vscode.Uri): Promise<EntryTarget> {
  try {
    const { type } = await vscode.workspace.fs.stat(uri);
    if ((type & vscode.FileType.Directory) !== 0) return 'folder';
    if ((type & vscode.FileType.File) !== 0) return 'file';
    return 'missing';
  } catch {
    return 'missing';
  }
}
