import * as vscode from 'vscode';
import { CONFIG_RELATIVE_PATH, parseConfig, type ConfigState } from '../core/config';
import {
  createMatcher,
  excludeSettingPatterns,
  filesExcludePatterns,
  type Matcher,
  type VisibilityRules,
} from '../core/visibility';

export type FolderShelf = {
  readonly folder: vscode.WorkspaceFolder;
  readonly configUri: vscode.Uri;
  readonly state: ConfigState;
  /** `files.exclude`: never shown. */
  readonly isExcluded: Matcher;
  /** `fileShelf.exclude` ∪ the `exclude` of fileshelf.json: shown dimmed with showHidden. */
  readonly isFiltered: Matcher;
};

/** What decides how a path inside an entry shows; `undefined` unless fileshelf.json is valid. */
export function visibilityRules(shelf: FolderShelf): VisibilityRules | undefined {
  if (shelf.state.kind !== 'ok') return undefined;
  const { hidden, shown } = shelf.state.config;
  return { isExcluded: shelf.isExcluded, isFiltered: shelf.isFiltered, hidden, shown };
}

export type UpdateResult =
  | { kind: 'written' }
  /** The op had nothing to change: nothing was written. */
  | { kind: 'unchanged' }
  | { kind: 'refused'; reason: 'dirty' | 'invalid' };

/** Gets the current text (`undefined`: no file yet) and returns the new one, or `undefined` to leave it alone. */
export type ConfigOp = (text: string | undefined) => string | undefined;

type ConfigRead = { kind: 'read'; text: string | undefined } | { kind: 'unreadable'; reason: string };

export function configUriOf(folder: vscode.WorkspaceFolder): vscode.Uri {
  return vscode.Uri.joinPath(folder.uri, ...CONFIG_RELATIVE_PATH.split('/'));
}

function configDirOf(folder: vscode.WorkspaceFolder): vscode.Uri {
  return vscode.Uri.joinPath(folder.uri, ...CONFIG_RELATIVE_PATH.split('/').slice(0, -1));
}

const folderKey = (folder: vscode.WorkspaceFolder): string => folder.uri.toString();

async function readConfigText(uri: vscode.Uri): Promise<ConfigRead> {
  try {
    return { kind: 'read', text: new TextDecoder().decode(await vscode.workspace.fs.readFile(uri)) };
  } catch (error) {
    if (error instanceof vscode.FileSystemError && error.code === 'FileNotFound') {
      return { kind: 'read', text: undefined };
    }
    return { kind: 'unreadable', reason: error instanceof Error ? error.message : String(error) };
  }
}

function stateOf(read: ConfigRead): ConfigState {
  return read.kind === 'read' ? parseConfig(read.text) : { kind: 'invalid', reason: read.reason };
}

function filesExcludeOf(folder: vscode.WorkspaceFolder): string[] {
  const setting: unknown = vscode.workspace.getConfiguration('files', folder.uri).get('exclude');
  return filesExcludePatterns(setting);
}

function shelfExcludeSettingOf(folder: vscode.WorkspaceFolder): string[] {
  const setting: unknown = vscode.workspace.getConfiguration('fileShelf', folder.uri).get('exclude');
  return excludeSettingPatterns(setting);
}

/**
 * The shelf of every workspace folder, kept in step with its fileshelf.json and
 * the exclude settings. The only writer of fileshelf.json.
 */
export class ShelfStore implements vscode.Disposable {
  private readonly shelves = new Map<string, FolderShelf>();
  /** Last load started per folder: a slower, older load must not overwrite a newer one. */
  private readonly loadGeneration = new Map<string, number>();
  /** The newest load per folder, so a write can wait for whichever load ends up applied. */
  private readonly latestLoad = new Map<string, Promise<boolean>>();
  private readonly watchers = new Map<string, vscode.Disposable>();
  private readonly changeEmitter = new vscode.EventEmitter<void>();
  private readonly subscriptions: vscode.Disposable[] = [];
  /** Writes run one after another, so two read-modify-write cycles never interleave. */
  private writeQueue: Promise<unknown> = Promise.resolve();
  private showHiddenValue = false;

  readonly onDidChange: vscode.Event<void> = this.changeEmitter.event;

  private constructor() {
    this.subscriptions.push(
      vscode.workspace.onDidChangeWorkspaceFolders(() => void this.syncFolders()),
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration('fileShelf.exclude') || event.affectsConfiguration('files.exclude')) {
          void this.reloadAll();
        }
      }),
    );
  }

  static async create(): Promise<ShelfStore> {
    const store = new ShelfStore();
    await store.syncFolders();
    return store;
  }

  /** In the order of the workspace folders. */
  get folders(): readonly FolderShelf[] {
    return (vscode.workspace.workspaceFolders ?? []).flatMap((folder) => this.shelves.get(folderKey(folder)) ?? []);
  }

  get showHidden(): boolean {
    return this.showHiddenValue;
  }

  set showHidden(value: boolean) {
    if (value === this.showHiddenValue) return;
    this.showHiddenValue = value;
    this.changeEmitter.fire();
  }

  /** Reads the current text from disk, applies `op` and writes, unless the text stays the same. */
  update(args: { folder: vscode.WorkspaceFolder; op: ConfigOp }): Promise<UpdateResult> {
    const result = this.writeQueue.then(() => this.write(args));
    this.writeQueue = result.catch(() => undefined);
    return result;
  }

  dispose(): void {
    for (const disposable of [...this.subscriptions, ...this.watchers.values(), this.changeEmitter]) {
      disposable.dispose();
    }
    this.watchers.clear();
  }

  private async write(args: { folder: vscode.WorkspaceFolder; op: ConfigOp }): Promise<UpdateResult> {
    const { folder, op } = args;
    const configUri = configUriOf(folder);

    const openDocument = vscode.workspace.textDocuments.find((doc) => doc.uri.toString() === configUri.toString());
    if (openDocument?.isDirty === true) {
      void vscode.window.showWarningMessage(vscode.l10n.t('Save .vscode/fileshelf.json before changing the shelf.'));
      return { kind: 'refused', reason: 'dirty' };
    }

    const read = await readConfigText(configUri);
    if (read.kind === 'unreadable' || parseConfig(read.text).kind === 'invalid') {
      void vscode.window.showWarningMessage(
        vscode.l10n.t('fileshelf.json is not valid; fix it before changing the shelf.'),
      );
      return { kind: 'refused', reason: 'invalid' };
    }

    const text = op(read.text);
    if (text === undefined || text === read.text) return { kind: 'unchanged' };
    await vscode.workspace.fs.createDirectory(configDirOf(folder));
    await vscode.workspace.fs.writeFile(configUri, new TextEncoder().encode(text));
    if (await this.load(folder)) this.changeEmitter.fire();
    await this.loadsSettled(folder);
    return { kind: 'written' };
  }

  /** Watches the current workspace folders, forgets removed ones and reloads them all. */
  private async syncFolders(): Promise<void> {
    const current = vscode.workspace.workspaceFolders ?? [];
    const currentKeys = new Set(current.map(folderKey));

    for (const [key, watcher] of this.watchers) {
      if (currentKeys.has(key)) continue;
      watcher.dispose();
      this.watchers.delete(key);
      this.shelves.delete(key);
      this.loadGeneration.delete(key);
      this.latestLoad.delete(key);
    }
    for (const folder of current) {
      if (!this.watchers.has(folderKey(folder))) this.watchers.set(folderKey(folder), this.watch(folder));
    }

    await Promise.all(current.map((folder) => this.load(folder)));
    this.changeEmitter.fire();
  }

  private watch(folder: vscode.WorkspaceFolder): vscode.Disposable {
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(folder, CONFIG_RELATIVE_PATH));
    const reload = (): void => {
      void this.load(folder).then((applied) => {
        if (applied) this.changeEmitter.fire();
      });
    };
    return vscode.Disposable.from(
      watcher,
      watcher.onDidCreate(reload),
      watcher.onDidChange(reload),
      watcher.onDidDelete(reload),
    );
  }

  private async reloadAll(): Promise<void> {
    const applied = await Promise.all((vscode.workspace.workspaceFolders ?? []).map((folder) => this.load(folder)));
    if (applied.some(Boolean)) this.changeEmitter.fire();
  }

  /**
   * Waits until no newer load is running for the folder. The write's own load
   * may be superseded by one the watcher starts for that very write; that one
   * read the file later, so waiting for it keeps `update`'s promise: once it
   * resolves, the state shows the write. The newer load fires `onDidChange` itself.
   */
  private async loadsSettled(folder: vscode.WorkspaceFolder): Promise<void> {
    const key = folderKey(folder);
    let latest: Promise<boolean> | undefined;
    while (latest !== this.latestLoad.get(key)) {
      latest = this.latestLoad.get(key);
      await latest;
    }
  }

  /** Reads one folder's shelf. `false` when a newer load started meanwhile or the folder left the workspace. */
  private load(folder: vscode.WorkspaceFolder): Promise<boolean> {
    const key = folderKey(folder);
    const generation = (this.loadGeneration.get(key) ?? 0) + 1;
    this.loadGeneration.set(key, generation);
    const loading = this.readAndApply({ folder, key, generation });
    this.latestLoad.set(key, loading);
    return loading;
  }

  private async readAndApply(args: { folder: vscode.WorkspaceFolder; key: string; generation: number }): Promise<boolean> {
    const { folder, key, generation } = args;

    const configUri = configUriOf(folder);
    const state = stateOf(await readConfigText(configUri));
    if (this.loadGeneration.get(key) !== generation || !this.watchers.has(key)) return false;

    const shelfExclude = state.kind === 'ok' ? state.config.exclude : [];
    const isExcluded = createMatcher(filesExcludeOf(folder));
    const isFiltered = createMatcher([...shelfExcludeSettingOf(folder), ...shelfExclude]);
    this.shelves.set(key, { folder, configUri, state, isExcluded, isFiltered });
    return true;
  }
}
