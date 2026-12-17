import { basename, type RelPath } from './paths';

export type DirEntry = { readonly name: string; readonly isDirectory: boolean };

/** Folders first, then natural, case-insensitive order by name. */
export function sortChildren<T extends DirEntry>(children: readonly T[]): T[] {
  return [...children].sort((a, b) => {
    if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });
  });
}

/**
 * Label of each first-level entry: its folder name. When two or more entries
 * share a label, they also get the relative path (prefixed with `rootName/`
 * when given) as description, to tell them apart.
 */
export function entryLabels(
  entries: readonly { key: string; path: RelPath; rootName?: string }[],
): Map<string, { label: string; description?: string }> {
  const counts = new Map<string, number>();
  for (const { path } of entries) {
    const label = basename(path);
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }

  const result = new Map<string, { label: string; description?: string }>();
  for (const { key, path, rootName } of entries) {
    const label = basename(path);
    if ((counts.get(label) ?? 0) > 1) {
      result.set(key, { label, description: rootName === undefined ? path : `${rootName}/${path}` });
    } else {
      result.set(key, { label });
    }
  }
  return result;
}
