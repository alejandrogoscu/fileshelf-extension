export const PALETTE = ['red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'purple', 'pink'] as const;

export type ColorName = (typeof PALETTE)[number];

const THEME_COLOR_IDS: Readonly<Record<ColorName, string>> = {
  red: 'charts.red',
  orange: 'charts.orange',
  yellow: 'charts.yellow',
  green: 'charts.green',
  cyan: 'terminal.ansiCyan',
  blue: 'charts.blue',
  purple: 'charts.purple',
  pink: 'terminal.ansiMagenta',
};

/**
 * Id of the built-in VS Code theme color for a palette color. Built-in ids are
 * always registered, so colors work right after install, without a reload.
 */
export function colorThemeId(color: ColorName): string {
  return THEME_COLOR_IDS[color];
}
