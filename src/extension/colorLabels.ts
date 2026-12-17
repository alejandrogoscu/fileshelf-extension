import * as vscode from 'vscode';
import type { ColorName } from '../core/palette';

/** The translated name of a palette color. One literal per call, so the translation guard sees them all. */
export function colorLabel(color: ColorName): string {
  switch (color) {
    case 'red':
      return vscode.l10n.t('Red');
    case 'orange':
      return vscode.l10n.t('Orange');
    case 'yellow':
      return vscode.l10n.t('Yellow');
    case 'green':
      return vscode.l10n.t('Green');
    case 'cyan':
      return vscode.l10n.t('Cyan');
    case 'blue':
      return vscode.l10n.t('Blue');
    case 'purple':
      return vscode.l10n.t('Purple');
    case 'pink':
      return vscode.l10n.t('Pink');
    default: {
      const exhaustive: never = color;
      return exhaustive;
    }
  }
}
