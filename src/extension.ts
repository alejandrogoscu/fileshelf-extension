import type * as vscode from 'vscode';

export type FileShelfApi = Record<string, never>;

export function activate(_context: vscode.ExtensionContext): FileShelfApi {
  return {};
}

export function deactivate(): void {}
