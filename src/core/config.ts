import { parse, printParseErrorCode, type ParseError } from 'jsonc-parser';
import { z } from 'zod';
import { PALETTE, type ColorName } from './palette';
import { isRelPath, type RelPath } from './paths';

export const CONFIG_RELATIVE_PATH = '.vscode/fileshelf.json';

export type ShelfConfig = {
  readonly exclude: readonly string[];
  readonly entries: readonly RelPath[];
  readonly hidden: ReadonlySet<RelPath>;
  /** Paths that show although a FileShelf filter matches them. */
  readonly shown: ReadonlySet<RelPath>;
  readonly colors: ReadonlyMap<RelPath, ColorName>;
};

export type ConfigState =
  | { readonly kind: 'absent' }
  | { readonly kind: 'invalid'; readonly reason: string }
  | { readonly kind: 'ok'; readonly config: ShelfConfig };

const relPathSchema = z.string().refine(isRelPath, 'invalid path');
const colorSchema = z.enum(PALETTE);

const fileSchema = z.strictObject({
  version: z.literal(1),
  exclude: z.array(z.string()).default([]),
  entries: z.array(relPathSchema).default([]),
  hidden: z.array(relPathSchema).default([]),
  shown: z.array(relPathSchema).default([]),
  colors: z.record(relPathSchema, colorSchema).default({}),
});

function formatPath(path: readonly PropertyKey[]): string {
  return path.reduce<string>((acc, key) => {
    if (typeof key === 'number') return `${acc}[${key}]`;
    const name = String(key);
    return acc === '' ? name : `${acc}.${name}`;
  }, '');
}

/** Keys were validated by the schema; the guard re-checks them so no cast is needed. */
function toColorMap(colors: Readonly<Record<string, ColorName>>): ReadonlyMap<RelPath, ColorName> {
  const map = new Map<RelPath, ColorName>();
  for (const [key, color] of Object.entries(colors)) {
    if (isRelPath(key)) map.set(key, color);
  }
  return map;
}

function invalid(reason: string): ConfigState {
  return { kind: 'invalid', reason };
}

/**
 * Parses the text of `.vscode/fileshelf.json` (JSONC) into a validated config.
 * `undefined` means the file does not exist. The `reason` of an invalid state
 * is a technical detail in English, not meant for translation.
 */
export function parseConfig(text: string | undefined): ConfigState {
  if (text === undefined) return { kind: 'absent' };

  const syntaxErrors: ParseError[] = [];
  const raw: unknown = parse(text, syntaxErrors, { allowTrailingComma: true });
  const firstSyntaxError = syntaxErrors[0];
  if (firstSyntaxError !== undefined) {
    return invalid(
      `${printParseErrorCode(firstSyntaxError.error)} at offset ${firstSyntaxError.offset}`,
    );
  }

  const result = fileSchema.safeParse(raw);
  if (!result.success) {
    const issue = result.error.issues[0];
    if (issue === undefined) return invalid('invalid content');
    const where = formatPath(issue.path);
    return invalid(where === '' ? issue.message : `${where}: ${issue.message}`);
  }

  const { exclude, entries, hidden, shown, colors } = result.data;
  return {
    kind: 'ok',
    config: {
      exclude,
      entries: [...new Set(entries)],
      hidden: new Set(hidden),
      shown: new Set(shown),
      colors: toColorMap(colors),
    },
  };
}
