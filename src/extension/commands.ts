import * as vscode from 'vscode';
import { z } from 'zod';
import {
  addEntry,
  createConfigText,
  hidePath,
  removeEntry,
  setColor,
  unhidePath,
} from '../core/edits';
import { colorThemeId, PALETTE, type ColorName } from '../core/palette';
import { isRelPath, type RelPath } from '../core/paths';
import { colorLabel } from './colorLabels';
import type { ShelfStore, UpdateResult } from './shelfStore';
import type { ShelfNode, ShelfTreeProvider } from './shelfTree';
import { relPathOf } from './shelfUri';

type Located = { readonly folder: vscode.WorkspaceFolder; readonly path: RelPath };

/** An operation of edits.ts. A refused update simply ends the command: the store has already told the user why. */
type PathOp = (args: { text: string; path: RelPath }) => string;

// `z.instanceof` rejects `Uri`: its constructor is not public in the typings.
const uriSchema = z.custom<vscode.Uri>((value) => value instanceof vscode.Uri);
const urisSchema = z.array(uriSchema).min(1);

/** What a command run from the shelf needs of the node it gets (VS Code passes the node itself). */
const nodeArgSchema = z.object({
  kind: z.enum(['entry', 'dir', 'file']),
  folder: z.object({ uri: uriSchema }),
  path: z.custom<RelPath>((value) => typeof value === 'string' && isRelPath(value)),
});

const sameUri = (a: vscode.Uri, b: vscode.Uri): boolean => a.toString() === b.toString();

/**
 * The node a shelf command acts on: its argument, or the selection when run
 * from a key binding. Only nodes of a current workspace folder count.
 */
function nodeTarget(arg: unknown, view: vscode.TreeView<ShelfNode>): Located | undefined {
  const parsed = nodeArgSchema.safeParse(arg ?? view.selection[0]);
  if (!parsed.success) return undefined;
  const { folder: claimed, path } = parsed.data;
  const folder = vscode.workspace.getWorkspaceFolder(claimed.uri);
  if (folder === undefined || !sameUri(folder.uri, claimed.uri)) return undefined;
  return { folder, path };
}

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

  const revealEntry = async ({ folder, path }: Located): Promise<void> => {
    const node: ShelfNode = tree.findNodes({ folder, path }).find((candidate) => candidate.kind === 'entry') ?? {
      kind: 'entry',
      folder,
      path,
      target: 'folder',
    };
    try {
      await view.reveal(node, { select: true, focus: true });
    } catch {
      // Revealing is a courtesy: the entry is on the shelf either way.
    }
  };

  const addEntries = async (uri: unknown, uris: unknown): Promise<void> => {
    const many = urisSchema.safeParse(uris);
    const one = uriSchema.safeParse(uri);
    const targets = many.success ? many.data : one.success ? [one.data] : [];

    const rejections = new Set<string>();
    let lastAdded: Located | undefined;
    for (const target of targets) {
      const candidate = await entryCandidate(target);
      if (candidate.kind === 'rejected') {
        rejections.add(candidate.message);
        continue;
      }
      const { located } = candidate;
      // Already an entry: `addEntry` leaves the text alone, nothing is written, and it is just revealed.
      const result = await store.update({
        folder: located.folder,
        op: (text) => (text === undefined ? createConfigText(located.path) : addEntry({ text, path: located.path })),
      });
      if (result.kind === 'refused') return;
      lastAdded = located;
    }
    for (const message of rejections) void vscode.window.showWarningMessage(message);
    if (lastAdded !== undefined) await revealEntry(lastAdded);
  };

  /** Applies an operation of edits.ts to the node's path. */
  const editPath = (target: Located, op: PathOp): Promise<UpdateResult> =>
    store.update({
      folder: target.folder,
      // Deleted since the node was shown: nothing to change.
      op: (text) => (text === undefined ? undefined : op({ text, path: target.path })),
    });

  const onNode =
    (op: PathOp) =>
    async (arg: unknown): Promise<UpdateResult | undefined> => {
      const target = nodeTarget(arg, view);
      return target === undefined ? undefined : editPath(target, op);
    };

  const pickColor = async (arg: unknown): Promise<UpdateResult | undefined> => {
    const target = nodeTarget(arg, view);
    if (target === undefined) return undefined;
    const picked = await vscode.window.showQuickPick(colorPicks(), {
      placeHolder: vscode.l10n.t('Pick a color'),
    });
    if (picked === undefined) return undefined;
    return editPath(target, (args) => setColor({ ...args, color: picked.color }));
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
    vscode.commands.registerCommand('fileShelf.hide', onNode(hidePath)),
    vscode.commands.registerCommand('fileShelf.unhide', onNode(unhidePath)),
    vscode.commands.registerCommand('fileShelf.removeEntry', onNode(removeEntry)),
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
