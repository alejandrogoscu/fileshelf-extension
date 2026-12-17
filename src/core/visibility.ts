import { escape, Minimatch } from 'minimatch';
import type { ColorName } from './palette';
import { parentOf, type RelPath } from './paths';

export type Matcher = (path: RelPath) => boolean;

/**
 * Builds a matcher from glob patterns, compared against the path relative to
 * the workspace folder. Dot files match. Invalid patterns are ignored.
 */
export function createMatcher(patterns: readonly string[]): Matcher {
  const matchers: Minimatch[] = [];
  for (const pattern of patterns) {
    try {
      // `!` and `#` are literal characters here, never negation or comment.
      matchers.push(new Minimatch(pattern, { dot: true, nonegate: true, nocomment: true }));
    } catch {
      // A pattern minimatch rejects (for example, too long) is skipped rather than breaking the shelf.
    }
  }
  return (path) => matchers.some((matcher) => matcher.match(path));
}

/** Patterns of a `files.exclude` setting: keys whose value is exactly `true`. */
export function filesExcludePatterns(setting: unknown): string[] {
  if (typeof setting !== 'object' || setting === null || Array.isArray(setting)) return [];
  return Object.entries(setting).flatMap(([pattern, value]) => (value === true ? [pattern] : []));
}

/** Patterns of a `fileShelf.exclude` setting: the string items of an array. */
export function excludeSettingPatterns(setting: unknown): string[] {
  if (!Array.isArray(setting)) return [];
  return setting.filter((item): item is string => typeof item === 'string');
}

/** The glob that matches `name` exactly, in any folder: glob characters in it are escaped. */
export function namePattern(name: string): string {
  return `**/${escape(name)}`;
}

export type Visibility = 'visible' | 'filteredShown' | 'hiddenShown' | 'notShown';

export type VisibilityRules = {
  /** `files.exclude`: VS Code's own filter, never shown. */
  readonly isExcluded: Matcher;
  /** `fileShelf.exclude` and the project's `exclude`: shown dimmed with showHidden. */
  readonly isFiltered: Matcher;
  /** Exceptions to `isFiltered` (not to `isExcluded`). */
  readonly shown: ReadonlySet<RelPath>;
  readonly hidden: ReadonlySet<RelPath>;
};

/**
 * Applies to children only, never to first-level entries (the caller decides).
 * Precedence: excluded by VS Code, then filtered by FileShelf (unless shown),
 * then hidden by hand.
 */
export function classify(args: { path: RelPath; rules: VisibilityRules; showHidden: boolean }): Visibility {
  const { path, rules, showHidden } = args;
  if (rules.isExcluded(path)) return 'notShown';
  if (rules.isFiltered(path) && !rules.shown.has(path)) return showHidden ? 'filteredShown' : 'notShown';
  if (rules.hidden.has(path)) return showHidden ? 'hiddenShown' : 'notShown';
  return 'visible';
}

/** The color of `path` or, failing that, of its nearest colored ancestor. */
export function effectiveColor(args: {
  path: RelPath;
  colors: ReadonlyMap<RelPath, ColorName>;
}): ColorName | undefined {
  const { colors } = args;
  for (let current: RelPath | undefined = args.path; current !== undefined; current = parentOf(current)) {
    const color = colors.get(current);
    if (color !== undefined) return color;
  }
  return undefined;
}

/**
 * Whether `path` shows inside the folder `ancestor`: neither it nor any folder
 * between them is left out. The ancestor itself does not count.
 */
export function shownWithin(args: {
  path: RelPath;
  ancestor: RelPath;
  rules: VisibilityRules;
  showHidden: boolean;
}): boolean {
  const { ancestor, ...rest } = args;
  for (let current: RelPath | undefined = args.path; current !== undefined && current !== ancestor; current = parentOf(current)) {
    if (classify({ ...rest, path: current }) === 'notShown') return false;
  }
  return true;
}
