import { parseRelPath, type RelPath } from './paths';

/** Test helper: builds a RelPath or fails loudly, so fixtures never need `as`. */
export function rel(raw: string): RelPath {
  const parsed = parseRelPath(raw);
  if (parsed === undefined) throw new Error(`invalid RelPath in test: ${JSON.stringify(raw)}`);
  return parsed;
}
