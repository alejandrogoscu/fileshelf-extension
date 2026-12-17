import { describe, expect, test } from 'vitest';
import { parseConfig, type ShelfConfig } from './config';
import {
  addEntry,
  createConfigText,
  hidePath,
  removeEntry,
  renamePath,
  setColor,
  unhidePath,
} from './edits';
import { rel } from './testHelpers';

const BASE = `{
  "version": 1,
  "exclude": ["**/*.test.py"],
  "entries": [
    // lo que toco a diario
    "backend/src/zukan/pipeline"
  ],
  "hidden": [
    "backend/src/zukan/pipeline/raw",
    "backend/src/zukan/pipeline/sources/wikidata/fetch.py"
  ],
  "colors": {
    /* colores */
    "backend/src/zukan/pipeline": "blue",
    "backend/src/zukan/pipeline/staging": "green",
    "backend/src/zukan/pipeline/sources": "purple"
  }
}
`;

function configOf(text: string): ShelfConfig {
  const state = parseConfig(text);
  if (state.kind !== 'ok') throw new Error(`expected a valid config, got ${JSON.stringify(state)}\n${text}`);
  return state.config;
}

const PIPELINE = rel('backend/src/zukan/pipeline');

describe('createConfigText', () => {
  test('is valid and holds the entry', () => {
    const text = createConfigText(rel('pipeline'));
    const config = configOf(text);
    expect(config.entries).toEqual(['pipeline']);
    expect(config.exclude).toEqual([]);
    expect(config.hidden.size).toBe(0);
    expect(config.colors.size).toBe(0);
  });

  test('is indented with 2 spaces and ends with a newline', () => {
    const text = createConfigText(rel('pipeline'));
    expect(text).toContain('\n  "version": 1');
    expect(text.endsWith('\n')).toBe(true);
  });
});

describe('addEntry', () => {
  test('appends the entry and keeps comments', () => {
    const text = addEntry({ text: BASE, path: rel('frontend') });
    expect(configOf(text).entries).toEqual([PIPELINE, 'frontend']);
    expect(text).toContain('// lo que toco a diario');
    expect(text).toContain('/* colores */');
  });

  test('does nothing when the entry is already there', () => {
    expect(addEntry({ text: BASE, path: PIPELINE })).toBe(BASE);
  });

  test('creates the entries property when it is missing', () => {
    const text = addEntry({ text: '{ "version": 1 }', path: rel('a') });
    expect(configOf(text).entries).toEqual(['a']);
  });

  test('works on an empty entries array', () => {
    const text = addEntry({ text: createConfigText(rel('a')).replace('"a"', ''), path: rel('b') });
    expect(configOf(text).entries).toEqual(['b']);
  });

  test('works when the text has trailing commas', () => {
    const text = addEntry({ text: '{ "version": 1, "entries": ["a",], }', path: rel('b') });
    expect(configOf(text).entries).toEqual(['a', 'b']);
  });
});

describe('addEntry with entries inside one another', () => {
  test('adding a folder absorbs the entries inside it, files and folders', () => {
    const text = addEntry({ text: '{ "version": 1, "entries": ["pipeline/cli.py", "notas", "pipeline/staging"] }', path: rel('pipeline') });
    expect(configOf(text).entries).toEqual(['notas', 'pipeline']);
  });

  test('absorbs entries at any depth', () => {
    const text = addEntry({ text: '{ "version": 1, "entries": ["a/b/c.txt", "a/b"] }', path: rel('a') });
    expect(configOf(text).entries).toEqual(['a']);
  });

  test('a shared prefix is not absorbed', () => {
    const text = addEntry({ text: '{ "version": 1, "entries": ["pipeline2/x"] }', path: rel('pipeline') });
    expect(configOf(text).entries).toEqual(['pipeline2/x', 'pipeline']);
  });

  test('adding something inside an entry leaves the text alone', () => {
    const text = '{ "version": 1, "entries": ["pipeline"] }';
    expect(addEntry({ text, path: rel('pipeline/cli.py') })).toBe(text);
  });

  test('keeps comments and hidden and colors of the absorbed paths', () => {
    const text = addEntry({ text: BASE, path: rel('backend/src/zukan') });
    const config = configOf(text);
    expect(config.entries).toEqual(['backend/src/zukan']);
    expect(config.colors).toEqual(configOf(BASE).colors);
    expect(config.hidden).toEqual(configOf(BASE).hidden);
    expect(text).toContain('// lo que toco a diario');
    expect(text).toContain('/* colores */');
  });
});

describe('removeEntry', () => {
  test('removes the entry and leaves hidden and colors alone', () => {
    const text = removeEntry({ text: BASE, path: PIPELINE });
    const config = configOf(text);
    expect(config.entries).toEqual([]);
    expect(config.hidden).toEqual(configOf(BASE).hidden);
    expect(config.colors).toEqual(configOf(BASE).colors);
    expect(text).toContain('/* colores */');
  });

  test('does nothing for a path that is not an entry', () => {
    expect(removeEntry({ text: BASE, path: rel('nope') })).toBe(BASE);
  });

  test('removes every copy of a repeated entry', () => {
    const text = removeEntry({ text: '{ "version": 1, "entries": ["a", "b", "a"] }', path: rel('a') });
    expect(configOf(text).entries).toEqual(['b']);
  });

  test('keeps the other entries in order', () => {
    const text = removeEntry({ text: '{ "version": 1, "entries": ["a", "b", "c"] }', path: rel('b') });
    expect(configOf(text).entries).toEqual(['a', 'c']);
  });
});

describe('hidePath / unhidePath', () => {
  const CLI = rel('backend/src/zukan/pipeline/cli.py');

  test('hidePath adds the path and keeps comments', () => {
    const text = hidePath({ text: BASE, path: CLI });
    expect(configOf(text).hidden.has(CLI)).toBe(true);
    expect(configOf(text).hidden.size).toBe(3);
    expect(text).toContain('// lo que toco a diario');
    expect(text).toContain('/* colores */');
  });

  test('hidePath is idempotent', () => {
    const once = hidePath({ text: BASE, path: CLI });
    expect(hidePath({ text: once, path: CLI })).toBe(once);
  });

  test('hidePath creates the hidden property when it is missing', () => {
    const text = hidePath({ text: '{ "version": 1 }', path: rel('a/b') });
    expect(configOf(text).hidden.has(rel('a/b'))).toBe(true);
  });

  test('unhidePath removes the path and keeps comments', () => {
    const raw = rel('backend/src/zukan/pipeline/raw');
    const text = unhidePath({ text: BASE, path: raw });
    expect(configOf(text).hidden.has(raw)).toBe(false);
    expect(configOf(text).hidden.size).toBe(1);
    expect(text).toContain('// lo que toco a diario');
    expect(text).toContain('/* colores */');
  });

  test('unhidePath does nothing for a path that is not hidden', () => {
    expect(unhidePath({ text: BASE, path: CLI })).toBe(BASE);
  });

  test('hide then unhide leaves the same config', () => {
    const text = unhidePath({ text: hidePath({ text: BASE, path: CLI }), path: CLI });
    expect(configOf(text)).toEqual(configOf(BASE));
  });
});

describe('setColor', () => {
  test('undefined removes the key', () => {
    const sources = rel('backend/src/zukan/pipeline/sources');
    const text = setColor({ text: BASE, path: sources, color: undefined });
    expect(configOf(text).colors.has(sources)).toBe(false);
    expect(configOf(text).colors.size).toBe(2);
    expect(text).toContain('/* colores */');
  });

  test('creates colors when the property is missing', () => {
    const text = setColor({ text: '{ "version": 1 }', path: rel('x'), color: 'red' });
    expect(configOf(text).colors.get(rel('x'))).toBe('red');
  });

  test('changes an existing color', () => {
    const staging = rel('backend/src/zukan/pipeline/staging');
    const text = setColor({ text: BASE, path: staging, color: 'pink' });
    expect(configOf(text).colors.get(staging)).toBe('pink');
    expect(configOf(text).colors.size).toBe(3);
  });

  test('keys with spaces, accents and # round-trip', () => {
    const notes = rel('notas con espacios/año #1.md');
    const text = setColor({ text: '{ "version": 1 }', path: notes, color: 'cyan' });
    expect(configOf(text).colors.get(notes)).toBe('cyan');
  });

  test('removing a color that is not set does nothing', () => {
    expect(setColor({ text: BASE, path: rel('nope'), color: undefined })).toBe(BASE);
  });
});

describe('renamePath', () => {
  test('rewrites entries, hidden and colors under the renamed folder', () => {
    const text = renamePath({ text: BASE, from: rel('backend'), to: rel('api') });
    const config = configOf(text);
    expect(config.entries).toEqual(['api/src/zukan/pipeline']);
    expect([...config.hidden]).toEqual([
      'api/src/zukan/pipeline/raw',
      'api/src/zukan/pipeline/sources/wikidata/fetch.py',
    ]);
    expect(config.colors.get(rel('api/src/zukan/pipeline/staging'))).toBe('green');
    expect(config.colors.get(rel('api/src/zukan/pipeline'))).toBe('blue');
    expect(config.colors.size).toBe(3);
    expect(text).not.toContain('backend');
    expect(text).toContain('// lo que toco a diario');
    expect(text).toContain('/* colores */');
  });

  test('does not touch paths that only share a prefix', () => {
    const text = '{ "version": 1, "entries": ["backend2/x"], "hidden": ["backend2/y"], "colors": { "backend2": "red" } }';
    expect(renamePath({ text, from: rel('backend'), to: rel('api') })).toBe(text);
  });

  test('renames a path that is itself an entry, colors and hidden', () => {
    const text = '{ "version": 1, "entries": ["a", "b"], "hidden": ["a"], "colors": { "a": "red" } }';
    const config = configOf(renamePath({ text, from: rel('a'), to: rel('z') }));
    expect(config.entries).toEqual(['z', 'b']);
    expect(config.hidden.has(rel('z'))).toBe(true);
    expect(config.colors.get(rel('z'))).toBe('red');
    expect(config.colors.has(rel('a'))).toBe(false);
  });

  test('renaming a file inside a folder only moves that path', () => {
    const text = renamePath({ text: BASE, from: rel('backend/src/zukan/pipeline/raw'), to: rel('backend/src/zukan/pipeline/bronze') });
    const config = configOf(text);
    expect(config.hidden.has(rel('backend/src/zukan/pipeline/bronze'))).toBe(true);
    expect(config.hidden.has(rel('backend/src/zukan/pipeline/raw'))).toBe(false);
    expect(config.entries).toEqual([PIPELINE]);
  });

  test('drops the duplicate when the new path already existed', () => {
    const text = '{ "version": 1, "entries": ["a", "b"], "hidden": ["a/x", "b/x"] }';
    const config = configOf(renamePath({ text, from: rel('a'), to: rel('b') }));
    expect(config.entries).toEqual(['b']);
    expect([...config.hidden]).toEqual(['b/x']);
  });

  test('when both paths have a color, the renamed one wins', () => {
    const text = '{ "version": 1, "colors": { "a": "red", "b": "blue" } }';
    const config = configOf(renamePath({ text, from: rel('a'), to: rel('b') }));
    expect([...config.colors]).toEqual([[rel('b'), 'red']]);
  });

  test('renaming to the same path changes nothing', () => {
    expect(renamePath({ text: BASE, from: rel('backend'), to: rel('backend') })).toBe(BASE);
  });

  test('nothing to rewrite gives the same text', () => {
    expect(renamePath({ text: BASE, from: rel('other'), to: rel('x') })).toBe(BASE);
  });

  test('moving a folder one level down rewrites children correctly', () => {
    const text = '{ "version": 1, "entries": ["a/b"], "colors": { "a/b/c": "red" } }';
    const config = configOf(renamePath({ text, from: rel('a/b'), to: rel('x/y/z') }));
    expect(config.entries).toEqual(['x/y/z']);
    expect(config.colors.get(rel('x/y/z/c'))).toBe('red');
  });
});

describe('removals keep the file well-formed (jsonc-parser 3.3.1 corrupts inline removals)', () => {
  const LAYOUTS: readonly (readonly [string, (items: string) => string])[] = [
    ['inline', (items) => `{ "version": 1, "entries": [${items}], "hidden": [] }`],
    ['compact', (items) => `{"version":1,"entries":[${items.replaceAll(', ', ',')}]}`],
    ['multi-line', (items) => `{\n  "version": 1,\n  "entries": [\n    ${items.replaceAll(', ', ',\n    ')}\n  ]\n}\n`],
    ['trailing comma', (items) => `{ "version": 1, "entries": [${items},], }`],
  ];

  describe.each(LAYOUTS)('%s layout', (_name, layout) => {
    const text = layout('"a", "b", "c"');

    test.each([
      ['first', 'a', ['b', 'c']],
      ['middle', 'b', ['a', 'c']],
      ['last', 'c', ['a', 'b']],
    ])('removing the %s entry', (_position, path, expected) => {
      const result = removeEntry({ text, path: rel(path) });
      expect(configOf(result).entries).toEqual(expected);
    });

    test('removing every entry one by one ends with an empty, valid array', () => {
      let current = text;
      for (const path of ['c', 'a', 'b']) current = removeEntry({ text: current, path: rel(path) });
      expect(configOf(current).entries).toEqual([]);
    });

    test('removing the only entry', () => {
      const single = layout('"a"');
      expect(configOf(removeEntry({ text: single, path: rel('a') })).entries).toEqual([]);
    });
  });

  test('removing the last inline entry leaves the exact text', () => {
    expect(removeEntry({ text: '{ "version": 1, "entries": ["a", "b"] }', path: rel('b') })).toBe(
      '{ "version": 1, "entries": ["a"] }',
    );
  });

  test('removing the first inline entry leaves the exact text', () => {
    expect(removeEntry({ text: '{ "version": 1, "entries": ["a", "b"] }', path: rel('a') })).toBe(
      '{ "version": 1, "entries": ["b"] }',
    );
  });

  test('removing a multi-line entry takes its line and nothing else', () => {
    const text = '{\n  "version": 1,\n  "entries": [\n    // keep me\n    "a",\n    "b"\n  ]\n}\n';
    expect(removeEntry({ text, path: rel('b') })).toBe(
      '{\n  "version": 1,\n  "entries": [\n    // keep me\n    "a"\n  ]\n}\n',
    );
    expect(removeEntry({ text, path: rel('a') })).toBe(
      '{\n  "version": 1,\n  "entries": [\n    // keep me\n    "b"\n  ]\n}\n',
    );
  });

  test('a comment between the previous entry and the removed last one survives', () => {
    const text = '{ "version": 1, "entries": [\n  "a",\n  // note\n  "b"] }';
    const result = removeEntry({ text, path: rel('b') });
    expect(configOf(result).entries).toEqual(['a']);
    expect(result).toContain('// note');
  });

  test('removing a color keeps the comment above the next one', () => {
    const text = '{\n  "version": 1,\n  "colors": {\n    "a": "red",\n    /* about b */\n    "b": "blue"\n  }\n}\n';
    const result = setColor({ text, path: rel('a'), color: undefined });
    expect(result).toContain('/* about b */');
    expect([...configOf(result).colors]).toEqual([[rel('b'), 'blue']]);
  });

  test('removing the last inline color keeps the object valid', () => {
    const text = '{ "version": 1, "colors": { "a": "red", "b": "blue" } }';
    expect(setColor({ text, path: rel('b'), color: undefined })).toBe('{ "version": 1, "colors": { "a": "red" } }');
    expect(setColor({ text, path: rel('a'), color: undefined })).toBe('{ "version": 1, "colors": { "b": "blue" } }');
  });

  test('renaming a color key keeps the comment above it', () => {
    const text = '{\n  "version": 1,\n  "colors": {\n    /* first */\n    "a": "red"\n  }\n}\n';
    const result = renamePath({ text, from: rel('a'), to: rel('z') });
    expect(result).toBe('{\n  "version": 1,\n  "colors": {\n    /* first */\n    "z": "red"\n  }\n}\n');
  });
});
