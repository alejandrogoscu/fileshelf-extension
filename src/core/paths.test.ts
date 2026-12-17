import { describe, expect, test } from 'vitest';
import {
  basename,
  childOf,
  enclosingEntry,
  isSameOrDescendant,
  parentOf,
  parseRelPath,
  rebase,
} from './paths';
import { rel } from './testHelpers';

describe('parseRelPath', () => {
  test.each(['pipeline', 'a/b/c.py', 'notas con espacios/año #1.md', '.vscode/fileshelf.json', 'a/.b', 'a/...'])(
    'accepts %j',
    (raw) => {
      expect(parseRelPath(raw)).toBe(raw);
    },
  );

  test.each(['', '/a', 'a/', 'a//b', './a', 'a/./b', 'a/../b', 'a\\b', '..', '.', '/'])('rejects %j', (raw) => {
    expect(parseRelPath(raw)).toBeUndefined();
  });
});

describe('isSameOrDescendant', () => {
  test.each([
    ['a/b', 'a', true],
    ['a', 'a', true],
    ['ab', 'a', false],
    ['a', 'a/b', false],
    ['a/b/c', 'a/b', true],
    ['a/bc', 'a/b', false],
  ])('(%s, ancestor %s) → %s', (path, ancestor, expected) => {
    expect(isSameOrDescendant({ path: rel(path), ancestor: rel(ancestor) })).toBe(expected);
  });
});

describe('rebase', () => {
  test('rewrites a descendant', () => {
    expect(rebase({ path: rel('backend/src/x.py'), from: rel('backend'), to: rel('api') })).toBe('api/src/x.py');
  });

  test('rewrites the path itself', () => {
    expect(rebase({ path: rel('backend'), from: rel('backend'), to: rel('api') })).toBe('api');
  });

  test('ignores paths that only share a prefix', () => {
    expect(rebase({ path: rel('backend2/x'), from: rel('backend'), to: rel('api') })).toBeUndefined();
  });

  test('can move into a deeper path', () => {
    expect(rebase({ path: rel('a/b.py'), from: rel('a'), to: rel('x/y/z') })).toBe('x/y/z/b.py');
  });
});

describe('parentOf', () => {
  test('returns the parent', () => {
    expect(parentOf(rel('a/b'))).toBe('a');
    expect(parentOf(rel('a/b/c'))).toBe('a/b');
  });

  test('is undefined at the first level', () => {
    expect(parentOf(rel('a'))).toBeUndefined();
  });
});

describe('childOf', () => {
  test('joins parent and name', () => {
    expect(childOf({ parent: rel('a'), name: 'b.py' })).toBe('a/b.py');
  });

  test('is undefined when the name cannot form a valid path', () => {
    expect(childOf({ parent: rel('a'), name: 'x\\y' })).toBeUndefined();
    expect(childOf({ parent: rel('a'), name: '..' })).toBeUndefined();
  });
});

describe('basename', () => {
  test('returns the last segment', () => {
    expect(basename(rel('a/b.py'))).toBe('b.py');
    expect(basename(rel('a'))).toBe('a');
  });
});

describe('enclosingEntry', () => {
  const entries = [rel('a'), rel('b')];

  test('returns the entry that contains the path', () => {
    expect(enclosingEntry({ entries, path: rel('a/x') })).toBe('a');
    expect(enclosingEntry({ entries, path: rel('a/x/y.py') })).toBe('a');
  });

  test('an entry does not contain itself', () => {
    expect(enclosingEntry({ entries, path: rel('a') })).toBeUndefined();
  });

  test('a shared prefix is not containment', () => {
    expect(enclosingEntry({ entries, path: rel('ab/x') })).toBeUndefined();
  });

  test('returns the first one in entries order', () => {
    expect(enclosingEntry({ entries: [rel('a/b'), rel('a')], path: rel('a/b/c') })).toBe('a/b');
  });
});
