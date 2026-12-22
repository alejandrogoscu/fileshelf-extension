/**
 * A path relative to a workspace folder: `/` separator, no leading or trailing
 * `/`, no empty, `.` or `..` segments, no `\`.
 * The brand is only ever produced by `isRelPath` / `parseRelPath`.
 */
export type RelPath = string & { readonly __brand: 'RelPath' };

const FORBIDDEN_SEGMENTS: ReadonlySet<string> = new Set(['', '.', '..']);

export function isRelPath(raw: string): raw is RelPath {
  if (raw.includes('\\')) return false;
  return raw.split('/').every((segment) => !FORBIDDEN_SEGMENTS.has(segment));
}

export function parseRelPath(raw: string): RelPath | undefined {
  return isRelPath(raw) ? raw : undefined;
}

export function isSameOrDescendant(args: { path: RelPath; ancestor: RelPath }): boolean {
  const { path, ancestor } = args;
  return path === ancestor || path.startsWith(`${ancestor}/`);
}

/** The first of `entries` that contains `path` (never `path` itself), if any. */
export function enclosingEntry(args: { entries: readonly RelPath[]; path: RelPath }): RelPath | undefined {
  const { entries, path } = args;
  return entries.find((entry) => entry !== path && isSameOrDescendant({ path, ancestor: entry }));
}

/** The deepest of `entries` that is `path` or contains it, if any. */
export function nearestEntry(args: { entries: readonly RelPath[]; path: RelPath }): RelPath | undefined {
  const entries = new Set(args.entries);
  for (let current: RelPath | undefined = args.path; current !== undefined; current = parentOf(current)) {
    if (entries.has(current)) return current;
  }
  return undefined;
}

/**
 * Every path from `entry` (not included) down to `path` (included), outermost
 * first. Empty when they are the same or `path` is not inside `entry`.
 */
export function pathsBelow(args: { entry: RelPath; path: RelPath }): RelPath[] {
  const { entry, path } = args;
  if (!isSameOrDescendant({ path, ancestor: entry })) return [];
  const paths: RelPath[] = [];
  for (let current: RelPath | undefined = path; current !== undefined && current !== entry; current = parentOf(current)) {
    paths.push(current);
  }
  return paths.reverse();
}

/** Moves `path` from under `from` to under `to`. `undefined` if `path` is not under `from`. */
export function rebase(args: { path: RelPath; from: RelPath; to: RelPath }): RelPath | undefined {
  const { path, from, to } = args;
  if (!isSameOrDescendant({ path, ancestor: from })) return undefined;
  return parseRelPath(`${to}${path.slice(from.length)}`);
}

/** `undefined` at the first level. */
export function parentOf(path: RelPath): RelPath | undefined {
  const index = path.lastIndexOf('/');
  return index === -1 ? undefined : parseRelPath(path.slice(0, index));
}

/**
 * `undefined` when `name` cannot form a valid path (for example a file name
 * containing `\`, which is legal on macOS and Linux).
 */
export function childOf(args: { parent: RelPath; name: string }): RelPath | undefined {
  return parseRelPath(`${args.parent}/${args.name}`);
}

export function basename(path: RelPath): string {
  return path.slice(path.lastIndexOf('/') + 1);
}
