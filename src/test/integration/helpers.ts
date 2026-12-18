import { isDeepStrictEqual } from 'node:util';
import * as vscode from 'vscode';
import * as assert from 'node:assert';
import type { FileShelfApi } from '../../extension';
import { parseConfig, type ConfigState } from '../../core/config';
import type { ShelfNode } from '../../extension/shelfTree';

export async function getApi(): Promise<FileShelfApi> {
  const ext = vscode.extensions.getExtension<FileShelfApi>('goscudev.fileshelf');
  if (ext === undefined) throw new Error('extension goscudev.fileshelf not found');
  return ext.activate();
}

export function fixtureFolder(): vscode.WorkspaceFolder {
  const folder = vscode.workspace.workspaceFolders?.[0];
  if (folder === undefined) throw new Error('tests need the fixture workspace folder');
  return folder;
}

export function fixtureUri(relative: string): vscode.Uri {
  return vscode.Uri.joinPath(fixtureFolder().uri, ...relative.split('/'));
}

export const configUri = (): vscode.Uri => fixtureUri('.vscode/fileshelf.json');

export async function waitFor(condition: () => boolean, what: string, timeoutMs = 5000): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/** The file watcher reports a write a few hundred ms late and refreshes the tree; lets that noise pass. */
export const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 400));

export function stateOf(api: FileShelfApi): ConfigState {
  const shelf = api.store.folders[0];
  if (shelf === undefined) throw new Error('the store has no folder');
  return shelf.state;
}

export async function readConfigFile(): Promise<string> {
  return new TextDecoder().decode(await vscode.workspace.fs.readFile(configUri()));
}

/** Writes the config file by hand and waits until the store reflects it. */
export async function writeConfig(api: FileShelfApi, content: unknown): Promise<void> {
  const text = typeof content === 'string' ? content : JSON.stringify(content, undefined, 2);
  const expected = parseConfig(text);
  await vscode.workspace.fs.writeFile(configUri(), new TextEncoder().encode(text));
  await waitFor(() => isDeepStrictEqual(stateOf(api), expected), 'the store to reload fileshelf.json');
}

/** Deletes the config file (if any) and waits until the store sees it absent. */
export async function deleteConfig(api: FileShelfApi): Promise<void> {
  try {
    await vscode.workspace.fs.delete(configUri());
  } catch {
    // Already absent.
  }
  await waitFor(() => stateOf(api).kind === 'absent', 'the store to see fileshelf.json absent');
}

export function labelOf(item: vscode.TreeItem): string {
  const { label } = item;
  if (label === undefined) return '';
  return typeof label === 'string' ? label : label.label;
}

/** The child of `parent` (the roots when `undefined`) whose label is `label`, as the tree delivers it. */
export async function childNode(api: FileShelfApi, parent: ShelfNode | undefined, label: string): Promise<ShelfNode> {
  const found = (await api.tree.getChildren(parent)).find((node) => labelOf(api.tree.getTreeItem(node)) === label);
  assert.ok(found, `no child "${label}"`);
  return found;
}

/** Follows labels from the roots: `nodeAt(api, 'pipeline', 'staging')`. */
export async function nodeAt(api: FileShelfApi, ...labels: string[]): Promise<ShelfNode> {
  let node: ShelfNode | undefined;
  for (const label of labels) node = await childNode(api, node, label);
  assert.ok(node, 'nodeAt needs at least one label');
  return node;
}
