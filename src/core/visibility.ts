import { escape, Minimatch } from 'minimatch';
import type { ColorName } from './palette';
import { parentOf, pathsBelow, type RelPath } from './paths';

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

/**
 * `filteredShown` and `hiddenShown` are filtered or hidden themselves;
 * `insideFiltered` and `insideHidden`, because of a folder that contains them.
 */
export type Visibility = 'visible' | 'filteredShown' | 'hiddenShown' | 'insideFiltered' | 'insideHidden' | 'notShown';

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
 * How `path` shows inside `entry`. Every folder on the way counts, but never the
 * entry itself. Anything `files.exclude` leaves out never shows; otherwise the
 * outermost filtered (unless shown) or hidden point decides for all it contains.
 * A point both filtered and hidden counts as filtered.
 */
export function classify(args: {
  path: RelPath;
  entry: RelPath;
  rules: VisibilityRules;
  showHidden: boolean;
}): Visibility {
  const { path, entry, rules, showHidden } = args;
  const way = pathsBelow({ entry, path });
  if (way.some(rules.isExcluded)) return 'notShown';
  for (const point of way) {
    const filtered = rules.isFiltered(point) && !rules.shown.has(point);
    if (!filtered && !rules.hidden.has(point)) continue;
    if (!showHidden) return 'notShown';
    if (point === path) return filtered ? 'filteredShown' : 'hiddenShown';
    return filtered ? 'insideFiltered' : 'insideHidden';
  }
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
