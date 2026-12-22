import * as vscode from 'vscode';
import { z } from 'zod';
import {
  addEntry,
  addExclude,
  createConfigText,
  hidePath,
  removeEntry,
  removeExclude,
  setColor,
  showWithin,
  unhideWithin,
  unshowPath,
} from '../core/edits';
import { colorThemeId, PALETTE, type ColorName } from '../core/palette';
import { basename, enclosingEntry, isRelPath, isSameOrDescendant, type RelPath } from '../core/paths';
import { classify, namePattern } from '../core/visibility';
import { colorLabel } from './colorLabels';
import { visibilityRules, type FolderShelf, type ShelfStore, type UpdateResult } from './shelfStore';
import { fileUriOf, lookOf, type ShelfNode, type ShelfTreeProvider } from './shelfTree';
import { relPathOf } from './shelfUri';

type Located = { readonly folder: vscode.WorkspaceFolder; readonly path: RelPath };

/** A node of the shelf: `entry` is the first-level entry it shows under, or its own path if it is one. */
type NodeTarget = Located & { readonly entry: RelPath };

/** What a command does to the text of fileshelf.json for one node. A refused update simply ends it: the store has told the user why. */
type NodeOp = (args: NodeTarget & { readonly text: string }) => string;

// `z.instanceof` rejects `Uri`: its constructor is not public in the typings.
const uriSchema = z.custom<vscode.Uri>((value) => value instanceof vscode.Uri);
const urisSchema = z.array(uriSchema).min(1);

const relPathSchema = z.custom<RelPath>((value) => typeof value === 'string' && isRelPath(value));
const locatedShape = { folder: z.object({ uri: uriSchema }), path: relPathSchema };
/** What a command run from the shelf needs of the node it gets (VS Code passes the node itself). */
const nodeArgSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('entry'), ...locatedShape }),
  z.object({ kind: z.enum(['dir', 'file']), ...locatedShape, entry: relPathSchema }),
]);

const sameUri = (a: vscode.Uri, b: vscode.Uri): boolean => a.toString() === b.toString();

/**
 * The nodes a shelf command acts on. VS Code passes the clicked node and, only
 * when it is part of a multiple selection, the selected ones; run from a key
 * binding it passes nothing, and the whole selection counts.
 */
function nodeTargets(args: { node: unknown; selected: unknown; view: vscode.TreeView<ShelfNode> }): NodeTarget[] {
  const { node, selected, view } = args;
  const many = z.array(z.unknown()).min(1).safeParse(selected);
  const nodes: readonly unknown[] = many.success ? many.data : node == null ? view.selection : [node];
  return nodes.flatMap((candidate) => locatedNode(candidate) ?? []);
}

/** Only nodes of a current workspace folder count. */
function locatedNode(node: unknown): NodeTarget | undefined {
  const parsed = nodeArgSchema.safeParse(node);
  if (!parsed.success) return undefined;
  const { folder: claimed, path } = parsed.data;
  const folder = vscode.workspace.getWorkspaceFolder(claimed.uri);
  if (folder === undefined || !sameUri(folder.uri, claimed.uri)) return undefined;
  return { folder, path, entry: parsed.data.kind === 'entry' ? path : parsed.data.entry };
}

/**
 * Drops the targets inside another targeted folder of the same entry: hiding the
 * folder covers them. An entry never covers: hiding it leaves what it contains in view.
 */
function outermost(targets: readonly NodeTarget[]): NodeTarget[] {
  return targets.filter(
    (target) =>
      !targets.some(
        (other) =>
          other.path !== other.entry &&
          other.path !== target.path &&
          other.entry === target.entry &&
          sameUri(other.folder.uri, target.folder.uri) &&
          isSameOrDescendant({ path: target.path, ancestor: other.path }),
      ),
  );
}

/** Something to add that an entry already contains. */
type InsideEntry = { kind: 'shown'; node: ShelfNode } | { kind: 'outOfView'; warning: string };

type Candidate = { kind: 'accepted'; located: Located } | { kind: 'rejected'; message: string };

/** Whether a URI from the Explorer (a file or a folder) can become an entry. */
async function entryCandidate(uri: vscode.Uri): Promise<Candidate> {
  const outside: Candidate = {
    kind: 'rejected',
    message: vscode.l10n.t('Only files and folders inside the workspace can be added.'),
  };
  const folder = vscode.workspace.getWorkspaceFolder(uri);
  if (folder === undefined) return outside;
  if (folder.uri.path.replace(/\/$/, '') === uri.path.replace(/\/$/, '')) {
    return { kind: 'rejected', message: vscode.l10n.t('That folder is already the workspace root.') };
  }
  const located = relPathOf(uri);
  if (located === undefined || !(await existsOnDisk(uri))) return outside;
  return { kind: 'accepted', located };
}

async function isDirectoryOnDisk(uri: vscode.Uri): Promise<boolean> {
  try {
    return ((await vscode.workspace.fs.stat(uri)).type & vscode.FileType.Directory) !== 0;
  } catch {
    return false;
  }
}

async function existsOnDisk(uri: vscode.Uri): Promise<boolean> {
  try {
    await vscode.workspace.fs.stat(uri);
    return true;
  } catch {
    return false;
  }
}

type ColorPick = vscode.QuickPickItem & { readonly color: ColorName | undefined };

function colorPicks(): ColorPick[] {
  return [
    ...PALETTE.map(
      (color): ColorPick => ({
        label: colorLabel(color),
        iconPath: new vscode.ThemeIcon('circle-filled', new vscode.ThemeColor(colorThemeId(color))),
        color,
      }),
    ),
    { label: vscode.l10n.t('No color'), iconPath: new vscode.ThemeIcon('circle-slash'), color: undefined },
  ];
}

export function registerCommands(args: {
  store: ShelfStore;
  tree: ShelfTreeProvider;
  view: vscode.TreeView<ShelfNode>;
}): vscode.Disposable[] {
  const { store, tree, view } = args;

  const shelfOf = (folder: vscode.WorkspaceFolder): FolderShelf | undefined =>
    store.folders.find((candidate) => sameUri(candidate.folder.uri, folder.uri));

  const entryNode = ({ folder, path }: Located): ShelfNode =>
    tree.findNodes({ folder, path }).find((candidate) => candidate.kind === 'entry') ?? {
      kind: 'entry',
      folder,
      path,
      target: 'folder',
    };

  const reveal = async (node: ShelfNode): Promise<void> => {
    try {
      await view.reveal(node, { select: true, focus: true });
    } catch {
      // Revealing is a courtesy: the path is on the shelf either way.
    }
  };

  /**
   * Where `located` already shows because an entry contains it: the node to
   * reveal, or the warning when a filter or a hide keeps it out of view there.
   */
  const insideEntry = async (located: Located): Promise<InsideEntry | undefined> => {
    const { folder, path } = located;
    const shelf = shelfOf(folder);
    if (shelf === undefined || shelf.state.kind !== 'ok') return undefined;
    const entry = enclosingEntry({ entries: shelf.state.config.entries, path });
    const rules = visibilityRules(shelf);
    if (entry === undefined || rules === undefined) return undefined;

    const look = lookOf(classify({ path, entry, rules, showHidden: store.showHidden }));
    if (look === undefined) {
      return {
        kind: 'outOfView',
        warning: vscode.l10n.t(
          '"{0}" is already inside "{1}" on the shelf, but it is filtered out or hidden there.',
          basename(path),
          basename(entry),
        ),
      };
    }
    const isDirectory = await isDirectoryOnDisk(fileUriOf(located));
    return { kind: 'shown', node: { kind: isDirectory ? 'dir' : 'file', folder, entry, path, look } };
  };

  const addEntries = async (uri: unknown, uris: unknown): Promise<void> => {
    const many = urisSchema.safeParse(uris);
    const one = uriSchema.safeParse(uri);
    const targets = many.success ? many.data : one.success ? [one.data] : [];

    const warnings = new Set<string>();
    // Resolved at the end: the tree only knows a new entry's node once it has refreshed.
    let toReveal: (() => ShelfNode) | undefined;
    for (const target of targets) {
      const candidate = await entryCandidate(target);
      if (candidate.kind === 'rejected') {
        warnings.add(candidate.message);
        continue;
      }
      const { located } = candidate;
      // An entry never sits inside another one: it is just revealed where it already shows.
      const inside = await insideEntry(located);
      if (inside !== undefined) {
        if (inside.kind === 'outOfView') warnings.add(inside.warning);
        else {
          const { node } = inside;
          toReveal = () => node;
        }
        continue;
      }
      // Already an entry: `addEntry` leaves the text alone, nothing is written, and it is just revealed.
      // Adding a folder drops the entries inside it in the same write.
      const result = await store.update({
        folder: located.folder,
        op: (text) => (text === undefined ? createConfigText(located.path) : addEntry({ text, path: located.path })),
      });
      if (result.kind === 'refused') break;
      toReveal = () => entryNode(located);
    }
    for (const message of warnings) void vscode.window.showWarningMessage(message);
    if (toReveal !== undefined) await reveal(toReveal());
  };

  /**
   * Applies `op` to every node, with a single write per
   * workspace folder. `refused` if any folder refused; `undefined` without targets.
   */
  const editPaths = async (targets: readonly NodeTarget[], op: NodeOp): Promise<UpdateResult | undefined> => {
    const byFolder = new Map<string, { folder: vscode.WorkspaceFolder; nodes: NodeTarget[] }>();
    for (const target of targets) {
      const key = target.folder.uri.toString();
      const group = byFolder.get(key) ?? { folder: target.folder, nodes: [] };
      group.nodes.push(target);
      byFolder.set(key, group);
    }

    const results: UpdateResult[] = [];
    for (const { folder, nodes } of byFolder.values()) {
      const result = await store.update({
        folder,
        // No text: deleted since the nodes were shown, nothing to change.
        op: (text) =>
          text === undefined ? undefined : nodes.reduce((current, target) => op({ ...target, text: current }), text),
      });
      results.push(result);
    }
    return (
      results.find(({ kind }) => kind === 'refused') ?? results.find(({ kind }) => kind === 'written') ?? results[0]
    );
  };

  const onNodes =
    (op: NodeOp) =>
    (node: unknown, selected: unknown): Promise<UpdateResult | undefined> =>
      editPaths(nodeTargets({ node, selected, view }), op);

  /** Inherited hiding is never written: only the outermost selected folders are. */
  const hide = (node: unknown, selected: unknown): Promise<UpdateResult | undefined> =>
    editPaths(outermost(nodeTargets({ node, selected, view })), hidePath);

  /** The project filter for the node's name: `**` + `/<name>`. */
  const hideByName: NodeOp = ({ text, path }) => addExclude({ text, pattern: namePattern(basename(path)) });
  const stopHidingByName: NodeOp = ({ text, path }) => removeExclude({ text, pattern: namePattern(basename(path)) });

  /** Unchanged when the folder has left the workspace meanwhile: its filters are gone with it. */
  const alwaysShow: NodeOp = ({ text, folder, entry, path }) => {
    const shelf = shelfOf(folder);
    return shelf === undefined ? text : showWithin({ text, entry, path, isFiltered: shelf.isFiltered });
  };

  const pickColor = async (node: unknown, selected: unknown): Promise<UpdateResult | undefined> => {
    const targets = nodeTargets({ node, selected, view });
    if (targets.length === 0) return undefined;
    const picked = await vscode.window.showQuickPick(colorPicks(), {
      placeHolder: vscode.l10n.t('Pick a color'),
    });
    if (picked === undefined) return undefined;
    return editPaths(targets, (args) => setColor({ ...args, color: picked.color }));
  };

  const openConfig = async (): Promise<void> => {
    const shelf = store.folders.find(({ state }) => state.kind !== 'absent');
    if (shelf === undefined) {
      void vscode.window.showInformationMessage(vscode.l10n.t('There is no shelf in this project yet.'));
      return;
    }
    await vscode.window.showTextDocument(shelf.configUri);
  };

  const syncShowHiddenContext = (): void => {
    void vscode.commands.executeCommand('setContext', 'fileShelf.showHidden', store.showHidden);
  };
  syncShowHiddenContext();

  return [
    store.onDidChange(syncShowHiddenContext),
    vscode.commands.registerCommand('fileShelf.addEntry', addEntries),
    vscode.commands.registerCommand('fileShelf.hide', hide),
    vscode.commands.registerCommand('fileShelf.unhide', onNodes(unhideWithin)),
    vscode.commands.registerCommand('fileShelf.removeEntry', onNodes(removeEntry)),
    vscode.commands.registerCommand('fileShelf.hideByName', onNodes(hideByName)),
    vscode.commands.registerCommand('fileShelf.stopHidingByName', onNodes(stopHidingByName)),
    vscode.commands.registerCommand('fileShelf.alwaysShow', onNodes(alwaysShow)),
    vscode.commands.registerCommand('fileShelf.stopAlwaysShowing', onNodes(unshowPath)),
    vscode.commands.registerCommand('fileShelf.setColor', pickColor),
    vscode.commands.registerCommand('fileShelf.showHidden', () => {
      store.showHidden = true;
    }),
    vscode.commands.registerCommand('fileShelf.hideHidden', () => {
      store.showHidden = false;
    }),
    vscode.commands.registerCommand('fileShelf.openConfig', openConfig),
  ];
}
