import * as vscode from 'vscode';
import { parseRelPath, type RelPath } from '../core/paths';

/**
 * FileShelf items use their own scheme as `resourceUri`, so the decorations
 * (color, dimming) apply to them and never leak into the Explorer or the tabs.
 */
export const SHELF_SCHEME = 'fileshelf';

/**
 * Same path; the original scheme travels in the query so the inverse is exact
 * (workspace resources carry no query of their own).
 */
export function toShelfUri(fileUri: vscode.Uri): vscode.Uri {
  return fileUri.with({ scheme: SHELF_SCHEME, query: fileUri.scheme });
}

export function toFileUri(shelfUri: vscode.Uri): vscode.Uri {
  return shelfUri.with({ scheme: shelfUri.query === '' ? 'file' : shelfUri.query, query: '' });
}

/** The workspace folder holding `fileUri` and the path inside it; `undefined` outside any folder or for the folder itself. */
export function relPathOf(fileUri: vscode.Uri): { folder: vscode.WorkspaceFolder; path: RelPath } | undefined {
  const folder = vscode.workspace.getWorkspaceFolder(fileUri);
  if (folder === undefined) return undefined;
  const prefix = folder.uri.path.endsWith('/') ? folder.uri.path : `${folder.uri.path}/`;
  if (!fileUri.path.startsWith(prefix)) return undefined;
  const path = parseRelPath(fileUri.path.slice(prefix.length));
  return path === undefined ? undefined : { folder, path };
}
