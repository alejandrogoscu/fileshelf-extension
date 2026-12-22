import {
  applyEdits,
  findNodeAtLocation,
  modify,
  parse,
  parseTree,
  type Edit,
  type FormattingOptions,
  type JSONPath,
  type Node,
} from 'jsonc-parser';
import type { ShelfConfig } from './config';
import type { ColorName } from './palette';
import { enclosingEntry, isRelPath, isSameOrDescendant, pathsBelow, rebase, type RelPath } from './paths';
import type { Matcher } from './visibility';

/*
 * Operations on the text of `.vscode/fileshelf.json`. Each one returns the new
 * text, built from minimal edits (`jsonc-parser`), so comments and formatting
 * survive. Precondition for all of them: `text` is valid according to
 * `parseConfig`; the caller guarantees it.
 */

const FORMATTING: FormattingOptions = { tabSize: 2, insertSpaces: true, eol: '\n' };

/** Arrays of paths: renames rewrite them. */
type PathArrayProperty = 'entries' | 'hidden' | 'shown';
type ArrayProperty = PathArrayProperty | 'exclude';

function edit(text: string, path: JSONPath, value: unknown, isArrayInsertion = false): string {
  return applyEdits(
    text,
    modify(text, path, value, { formattingOptions: FORMATTING, isArrayInsertion }),
  );
}

function readRoot(text: string): Record<string, unknown> {
  const root: unknown = parse(text, [], { allowTrailingComma: true });
  if (typeof root !== 'object' || root === null || Array.isArray(root)) return {};
  return Object.fromEntries(Object.entries(root));
}

function readStrings(text: string, property: ArrayProperty): string[] {
  const value = readRoot(text)[property];
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string');
}

function readColors(text: string): [string, unknown][] {
  const value = readRoot(text)['colors'];
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return [];
  return Object.entries(value);
}

function hasProperty(text: string, property: string): boolean {
  return property in readRoot(text);
}

function childrenOf(text: string, containerPath: JSONPath): Node[] {
  const root = parseTree(text, [], { allowTrailingComma: true });
  const container = root === undefined ? undefined : findNodeAtLocation(root, containerPath);
  return container?.children ?? [];
}

function isBlank(fragment: string): boolean {
  return fragment.trim() === '';
}

function skipSpaces(text: string, from: number): number {
  let index = from;
  while (text[index] === ' ' || text[index] === '\t') index += 1;
  return index;
}

function skipWhitespace(text: string, from: number): number {
  let index = from;
  while (index < text.length && isBlank(text.charAt(index))) index += 1;
  return index;
}

/** Edit that deletes `[start, end)`, taking the whole line(s) when nothing else is on them. */
function deleteSpan(text: string, start: number, end: number): Edit {
  const lineStart = text.lastIndexOf('\n', start - 1) + 1;
  const newline = text.indexOf('\n', end);
  const lineEnd = newline === -1 ? text.length : newline;
  if (isBlank(text.slice(lineStart, start)) && isBlank(text.slice(end, lineEnd))) {
    const stop = newline === -1 ? text.length : newline + 1;
    return { offset: lineStart, length: stop - lineStart, content: '' };
  }
  return { offset: start, length: skipSpaces(text, end) - start, content: '' };
}

/**
 * Deletes the `index`-th child of the array or object at `containerPath`,
 * together with one adjacent comma, and nothing else (comments stay).
 * `jsonc-parser`'s own `modify(…, undefined)` is not used here: in 3.3.1 it
 * leaves a stray quote when the last child of an inline array or object is
 * removed, and with formatting options it reformats the whole document.
 */
function removeChild(text: string, containerPath: JSONPath, index: number): string {
  const children = childrenOf(text, containerPath);
  const node = children[index];
  if (node === undefined) return text;

  const start = node.offset;
  const end = node.offset + node.length;
  const afterNode = skipWhitespace(text, end);

  if (text[afterNode] === ',') {
    return applyEdits(text, [deleteSpan(text, start, afterNode + 1)]);
  }

  const previous = children[index - 1];
  if (previous === undefined) return applyEdits(text, [deleteSpan(text, start, end)]);

  const commaAt = skipWhitespace(text, previous.offset + previous.length);
  const comma: Edit = { offset: commaAt, length: 1, content: '' };
  if (text[commaAt] === ',' && isBlank(text.slice(commaAt + 1, start))) {
    const lineStart = text.lastIndexOf('\n', start - 1) + 1;
    // Inline: take comma, spaces and element in one cut. Own line: cut the line and the comma.
    if (!isBlank(text.slice(lineStart, start))) {
      return applyEdits(text, [{ offset: commaAt, length: end - commaAt, content: '' }]);
    }
  }
  const edits = [deleteSpan(text, start, end)];
  if (text[commaAt] === ',') edits.push(comma);
  return applyEdits(text, edits);
}

function colorKeyIndex(text: string, key: string): number {
  return childrenOf(text, ['colors']).findIndex((property) => property.children?.[0]?.value === key);
}

function removeColor(text: string, key: string): string {
  const index = colorKeyIndex(text, key);
  return index === -1 ? text : removeChild(text, ['colors'], index);
}

/** Renames a color key where it stands, so the comments around it stay attached. */
function renameColorKey(args: { text: string; from: string; to: string }): string {
  const { text, from, to } = args;
  const keyNode = childrenOf(text, ['colors'])[colorKeyIndex(text, from)]?.children?.[0];
  if (keyNode === undefined) return text;
  return applyEdits(text, [{ offset: keyNode.offset, length: keyNode.length, content: JSON.stringify(to) }]);
}

function appendTo(args: { text: string; property: ArrayProperty; value: string }): string {
  const { text, property, value } = args;
  if (readStrings(text, property).includes(value)) return text;
  if (!hasProperty(text, property)) return edit(text, [property], [value]);
  return edit(text, [property, -1], value, true);
}

function removeFrom(args: { text: string; property: ArrayProperty; value: string }): string {
  const { property, value } = args;
  let text = args.text;
  const indexes = readStrings(text, property).flatMap((item, index) => (item === value ? [index] : []));
  // From the end, so earlier indexes stay valid.
  for (const index of indexes.reverse()) text = removeChild(text, [property], index);
  return text;
}

export function createConfigText(entry: RelPath): string {
  const config = { version: 1, exclude: [], entries: [entry], hidden: [], shown: [], colors: {} };
  return `${JSON.stringify(config, null, 2)}\n`;
}

/**
 * An entry never sits inside another one: nothing changes when `path` is
 * already an entry or inside one, and adding a folder drops the entries inside it.
 */
export function addEntry(args: { text: string; path: RelPath }): string {
  const { path } = args;
  const entries = readStrings(args.text, 'entries').filter(isRelPath);
  if (entries.includes(path) || enclosingEntry({ entries, path }) !== undefined) return args.text;
  let text = args.text;
  for (const inner of new Set(entries.filter((entry) => isSameOrDescendant({ path: entry, ancestor: path })))) {
    text = removeFrom({ text, property: 'entries', value: inner });
  }
  return appendTo({ text, property: 'entries', value: path });
}

/** Leaves `hidden` and `colors` alone: they belong to the path, not to the entry. */
export function removeEntry(args: { text: string; path: RelPath }): string {
  return removeFrom({ text: args.text, property: 'entries', value: args.path });
}

export function hidePath(args: { text: string; path: RelPath }): string {
  return appendTo({ text: args.text, property: 'hidden', value: args.path });
}

/**
 * Stops hiding `path` and every folder between it and `entry`, so it shows again.
 * The entry itself, and anything hidden off that way, stay as they are.
 */
export function unhideWithin(args: { text: string; entry: RelPath; path: RelPath }): string {
  return pathsBelow(args).reduce((text, value) => removeFrom({ text, property: 'hidden', value }), args.text);
}

/** Adds a glob to the project's `exclude`, once. */
export function addExclude(args: { text: string; pattern: string }): string {
  return appendTo({ text: args.text, property: 'exclude', value: args.pattern });
}

/** Removes exactly that glob from the project's `exclude`; other patterns stay. */
export function removeExclude(args: { text: string; pattern: string }): string {
  return removeFrom({ text: args.text, property: 'exclude', value: args.pattern });
}

/**
 * Makes `path` show inside `entry` although a FileShelf filter matches it or a
 * folder on the way. Only what `isFiltered` matches is added to `shown`.
 */
export function showWithin(args: {
  text: string;
  entry: RelPath;
  path: RelPath;
  isFiltered: Matcher;
}): string {
  return pathsBelow(args)
    .filter((point) => args.isFiltered(point))
    .reduce((text, value) => appendTo({ text, property: 'shown', value }), args.text);
}

export function unshowPath(args: { text: string; path: RelPath }): string {
  return removeFrom({ text: args.text, property: 'shown', value: args.path });
}

/** `undefined` removes the color. */
export function setColor(args: { text: string; path: RelPath; color: ColorName | undefined }): string {
  const { text, path, color } = args;
  if (color === undefined) return removeColor(text, path);
  return edit(text, ['colors', path], color);
}

/** `undefined` when `raw` is not under `from` (or is not a valid path at all). */
function movedPath(args: { raw: string; from: RelPath; to: RelPath }): RelPath | undefined {
  const { raw, from, to } = args;
  return isRelPath(raw) ? rebase({ path: raw, from, to }) : undefined;
}

function renameInArray(args: { text: string; property: PathArrayProperty; from: RelPath; to: RelPath }): string {
  const { property, from, to } = args;
  let text = args.text;

  readStrings(text, property).forEach((item, index) => {
    const moved = movedPath({ raw: item, from, to });
    if (moved !== undefined) text = edit(text, [property, index], moved);
  });

  // The new path may already have been there: keep the first occurrence only.
  const seen = new Set<string>();
  const duplicates: number[] = [];
  readStrings(text, property).forEach((item, index) => {
    if (seen.has(item)) duplicates.push(index);
    seen.add(item);
  });
  for (const index of duplicates.reverse()) text = removeChild(text, [property], index);
  return text;
}

/**
 * Does the shelf say anything (entry, hidden, shown, color) about `path` or below it?
 * Lives next to `renamePath` so both always cover the same fields.
 */
export function mentionsPath(args: { config: ShelfConfig; path: RelPath }): boolean {
  const { config, path } = args;
  const under = (candidate: RelPath): boolean => isSameOrDescendant({ path: candidate, ancestor: path });
  return (
    config.entries.some(under) ||
    [...config.hidden].some(under) ||
    [...config.shown].some(under) ||
    [...config.colors.keys()].some(under)
  );
}

/**
 * Rewrites every path under `from` (entries, hidden, shown and color keys) to live
 * under `to`. Paths that merely share a prefix (`backend2` vs `backend`) are
 * untouched. If the new path already existed, the renamed one replaces it:
 * the moved folder is the live one. Moving a path into itself (`to` under
 * `from`) is not supported; the file system cannot do it either.
 */
export function renamePath(args: { text: string; from: RelPath; to: RelPath }): string {
  const { from, to } = args;
  if (from === to) return args.text;

  let text = renameInArray({ text: args.text, property: 'entries', from, to });
  text = renameInArray({ text, property: 'hidden', from, to });
  text = renameInArray({ text, property: 'shown', from, to });

  const moves = readColors(text).flatMap(([key, color]) => {
    const moved = movedPath({ raw: key, from, to });
    return moved === undefined ? [] : [{ key, moved, color }];
  });
  const movingKeys = new Set(moves.map((move) => move.key));
  for (const { key, moved } of moves) {
    // A stale color already on the destination is replaced by the one that moved.
    if (!movingKeys.has(moved)) text = removeColor(text, moved);
    text = renameColorKey({ text, from: key, to: moved });
  }
  return text;
}
