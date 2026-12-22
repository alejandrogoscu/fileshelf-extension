import * as vscode from 'vscode';
import { colorThemeId } from '../core/palette';
import { nearestEntry } from '../core/paths';
import { classify, effectiveColor } from '../core/visibility';
import { visibilityRules, type ShelfStore } from './shelfStore';
import { lookOf } from './shelfTree';
import { relPathOf, SHELF_SCHEME, toFileUri } from './shelfUri';

/**
 * Colors and dims FileShelf items. It only answers for the `fileshelf` scheme,
 * so nothing it decides ever shows in the Explorer, the tabs or other views.
 */
export class ShelfDecorationProvider implements vscode.FileDecorationProvider, vscode.Disposable {
  private readonly store: ShelfStore;
  private readonly changeEmitter = new vscode.EventEmitter<undefined>();
  private readonly subscription: vscode.Disposable;

  readonly onDidChangeFileDecorations: vscode.Event<undefined> = this.changeEmitter.event;

  constructor(store: ShelfStore) {
    this.store = store;
    // Any change (colors, hidden items, showHidden) may affect any item: refresh them all.
    this.subscription = store.onDidChange(() => this.changeEmitter.fire(undefined));
  }

  provideFileDecoration(uri: vscode.Uri): vscode.FileDecoration | undefined {
    if (uri.scheme !== SHELF_SCHEME) return undefined;
    const located = relPathOf(toFileUri(uri));
    if (located === undefined) return undefined;
    const shelf = this.store.folders.find((candidate) => candidate.folder.uri.toString() === located.folder.uri.toString());
    if (shelf === undefined || shelf.state.kind !== 'ok') return undefined;
    const { config } = shelf.state;
    const rules = visibilityRules(shelf);
    if (rules === undefined) return undefined;

    // A decoration belongs to the URI: when entries are nested, the nearest one decides.
    const entry = nearestEntry({ entries: config.entries, path: located.path });
    if (entry !== undefined) {
      const look = lookOf(classify({ path: located.path, entry, rules, showHidden: this.store.showHidden }));
      if (look !== undefined && look !== 'normal') return decoration(new vscode.ThemeColor('disabledForeground'));
    }

    const color = effectiveColor({ path: located.path, colors: config.colors });
    return color === undefined ? undefined : decoration(new vscode.ThemeColor(colorThemeId(color)));
  }

  dispose(): void {
    this.subscription.dispose();
    this.changeEmitter.dispose();
  }
}

function decoration(color: vscode.ThemeColor): vscode.FileDecoration {
  const result = new vscode.FileDecoration(undefined, undefined, color);
  result.propagate = false;
  return result;
}
