import { describe, expect, test } from 'vitest';
import { parseConfig, type ConfigState, type ShelfConfig } from './config';
import { PALETTE, colorThemeId } from './palette';
import { rel } from './testHelpers';

const SPEC_EXAMPLE = `{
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
    "backend/src/zukan/pipeline": "blue",
    "backend/src/zukan/pipeline/staging": "green",
    "backend/src/zukan/pipeline/sources": "purple"
  }
}`;

function expectOk(state: ConfigState): ShelfConfig {
  if (state.kind !== 'ok') throw new Error(`expected ok, got ${JSON.stringify(state)}`);
  return state.config;
}

describe('palette', () => {
  test('has the fixed order', () => {
    expect(PALETTE).toEqual(['red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'purple', 'pink']);
  });

  test('colorThemeId prefixes the theme color id', () => {
    expect(colorThemeId('green')).toBe('fileShelf.color.green');
  });
});

describe('parseConfig', () => {
  test('undefined text is absent', () => {
    expect(parseConfig(undefined)).toEqual({ kind: 'absent' });
  });

  test('parses the spec example, comments included', () => {
    const config = expectOk(parseConfig(SPEC_EXAMPLE));
    expect(config.exclude).toEqual(['**/*.test.py']);
    expect(config.entries).toEqual(['backend/src/zukan/pipeline']);
    expect(config.colors.get(rel('backend/src/zukan/pipeline/staging'))).toBe('green');
    expect(config.hidden.has(rel('backend/src/zukan/pipeline/raw'))).toBe(true);
    expect(config.hidden.size).toBe(2);
    expect(config.colors.size).toBe(3);
  });

  test('accepts trailing commas', () => {
    const config = expectOk(parseConfig('{ "version": 1, "entries": ["a",], }'));
    expect(config.entries).toEqual(['a']);
  });

  test('a bare version gives an empty config', () => {
    const config = expectOk(parseConfig('{ "version": 1 }'));
    expect(config.exclude).toEqual([]);
    expect(config.entries).toEqual([]);
    expect(config.hidden.size).toBe(0);
    expect(config.shown.size).toBe(0);
    expect(config.colors.size).toBe(0);
  });

  test('shown holds paths that always show', () => {
    const config = expectOk(parseConfig('{ "version": 1, "shown": ["p/__init__.py"] }'));
    expect(config.shown.has(rel('p/__init__.py'))).toBe(true);
    expect(config.shown.size).toBe(1);
  });

  test('duplicate entries are kept once, in first-seen order', () => {
    const config = expectOk(parseConfig('{ "version": 1, "entries": ["a", "b", "a"] }'));
    expect(config.entries).toEqual(['a', 'b']);
  });

  test.each([
    ['wrong version', '{ "version": 2 }'],
    ['missing version', '{}'],
    ['unknown key (typo)', '{ "version": 1, "exlude": [] }'],
    ['absolute entry', '{ "version": 1, "entries": ["/abs"] }'],
    ['entry with ..', '{ "version": 1, "entries": ["a/../b"] }'],
    ['hidden with backslash', '{ "version": 1, "hidden": ["a\\\\b"] }'],
    ['color outside the palette', '{ "version": 1, "colors": { "a": "magenta" } }'],
    ['color key that is not a path', '{ "version": 1, "colors": { "/a": "red" } }'],
    ['exclude not strings', '{ "version": 1, "exclude": [1] }'],
    ['shown not strings', '{ "version": 1, "shown": [1] }'],
    ['shown with an absolute path', '{ "version": 1, "shown": ["/abs"] }'],
    ['broken syntax', '{ "version": 1, '],
    ['empty text', ''],
    ['not an object', '[1]'],
    ['null', 'null'],
  ])('invalid: %s', (_name, text) => {
    const state = parseConfig(text);
    expect(state.kind).toBe('invalid');
  });

  test('reason points at the failing field', () => {
    const state = parseConfig('{ "version": 1, "entries": ["/abs"] }');
    if (state.kind !== 'invalid') throw new Error('expected invalid');
    expect(state.reason).toContain('entries[0]');
  });

  test('reason reports a syntax error', () => {
    const state = parseConfig('{ "version": 1, ');
    if (state.kind !== 'invalid') throw new Error('expected invalid');
    expect(state.reason.length).toBeGreaterThan(0);
  });
});
