export const PALETTE = ['red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'purple', 'pink'] as const;

export type ColorName = (typeof PALETTE)[number];

/**
 * Id of the theme color contributed in `package.json` for a palette color.
 * Each has a fixed hex default, so it looks the same in every theme.
 */
export function colorThemeId(color: ColorName): string {
  return `fileShelf.color.${color}`;
}
