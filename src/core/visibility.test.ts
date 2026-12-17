import { describe, expect, test } from 'vitest';
import {
  classify,
  createMatcher,
  effectiveColor,
  excludeSettingPatterns,
  filesExcludePatterns,
  shownWithin,
} from './visibility';
import type { ColorName } from './palette';
import type { RelPath } from './paths';
import { rel } from './testHelpers';

describe('createMatcher', () => {
  test('matches a glob at any depth, including the root', () => {
    const isFiltered = createMatcher(['**/__init__.py']);
    expect(isFiltered(rel('pipeline/__init__.py'))).toBe(true);
    expect(isFiltered(rel('__init__.py'))).toBe(true);
    expect(isFiltered(rel('a/b/c/__init__.py'))).toBe(true);
    expect(isFiltered(rel('pipeline/init.py'))).toBe(false);
  });

  test('matches dot files and dot folders', () => {
    const isFiltered = createMatcher(['**/.git']);
    expect(isFiltered(rel('.git'))).toBe(true);
    expect(isFiltered(rel('sub/.git'))).toBe(true);
  });

  test('matches extensions', () => {
    const isFiltered = createMatcher(['**/*.tmp']);
    expect(isFiltered(rel('pipeline/scratch.tmp'))).toBe(true);
    expect(isFiltered(rel('pipeline/scratch.py'))).toBe(false);
  });

  test('with no patterns nothing is filtered', () => {
    expect(createMatcher([])(rel('a'))).toBe(false);
  });

  test('a pattern minimatch rejects is ignored and the others still apply', () => {
    const isFiltered = createMatcher(['a'.repeat(70_000), '**/*.tmp']);
    expect(isFiltered(rel('x.tmp'))).toBe(true);
    expect(isFiltered(rel('x.py'))).toBe(false);
  });

  test('a leading ! is literal, not a negation', () => {
    const isFiltered = createMatcher(['!keep']);
    expect(isFiltered(rel('other'))).toBe(false);
    expect(isFiltered(rel('!keep'))).toBe(true);
  });

  test('a leading # is literal, not a comment', () => {
    expect(createMatcher(['#x'])(rel('#x'))).toBe(true);
  });

  test('matches paths with spaces and accents', () => {
    const isFiltered = createMatcher(['notas con espacios/**']);
    expect(isFiltered(rel('notas con espacios/año #1.md'))).toBe(true);
  });
});

describe('filesExcludePatterns', () => {
  test('keeps only keys whose value is exactly true', () => {
    expect(
      filesExcludePatterns({ '**/.git': true, '**/*.js': { when: '$(basename).ts' }, x: false }),
    ).toEqual(['**/.git']);
  });

  test.each([['basura'], [undefined], [null], [42], [['a']]])('non-object %j gives no patterns', (setting) => {
    expect(filesExcludePatterns(setting)).toEqual([]);
  });
});

describe('excludeSettingPatterns', () => {
  test('keeps the string items of an array', () => {
    expect(excludeSettingPatterns(['**/__init__.py', 42, null, '**/__pycache__'])).toEqual([
      '**/__init__.py',
      '**/__pycache__',
    ]);
  });

  test.each([['basura'], [undefined], [null], [42], [{ a: true }]])('non-array %j gives no patterns', (setting) => {
    expect(excludeSettingPatterns(setting)).toEqual([]);
  });
});

describe('classify', () => {
  const hidden: ReadonlySet<RelPath> = new Set([rel('p/raw'), rel('p/__init__.py')]);
  const isFiltered = createMatcher(['**/__init__.py']);

  test('filtered wins over hidden, even when hidden items are shown', () => {
    expect(classify({ path: rel('p/__init__.py'), isFiltered, hidden, showHidden: true })).toBe('notShown');
  });

  test('hidden by hand is shown dimmed when showHidden is on', () => {
    expect(classify({ path: rel('p/raw'), isFiltered, hidden, showHidden: true })).toBe('hiddenShown');
  });

  test('hidden by hand is not shown when showHidden is off', () => {
    expect(classify({ path: rel('p/raw'), isFiltered, hidden, showHidden: false })).toBe('notShown');
  });

  test('anything else is visible', () => {
    expect(classify({ path: rel('p/cli.py'), isFiltered, hidden, showHidden: false })).toBe('visible');
  });

  test('hiding does not cascade by itself: descendants of a hidden folder are classified on their own', () => {
    expect(classify({ path: rel('p/raw/x.py'), isFiltered, hidden, showHidden: false })).toBe('visible');
  });
});

describe('effectiveColor', () => {
  const colors: ReadonlyMap<RelPath, ColorName> = new Map<RelPath, ColorName>([
    [rel('p'), 'blue'],
    [rel('p/staging'), 'green'],
  ]);

  test('the nearest ancestor with a color wins', () => {
    expect(effectiveColor({ path: rel('p/staging/merge.py'), colors })).toBe('green');
  });

  test('inherits from a farther ancestor', () => {
    expect(effectiveColor({ path: rel('p/cli.py'), colors })).toBe('blue');
  });

  test('a path with its own color uses it', () => {
    expect(effectiveColor({ path: rel('p'), colors })).toBe('blue');
    expect(effectiveColor({ path: rel('p/staging'), colors })).toBe('green');
  });

  test('no colored ancestor gives undefined', () => {
    expect(effectiveColor({ path: rel('q'), colors })).toBeUndefined();
  });

  test('a sibling that only shares a prefix does not inherit', () => {
    expect(effectiveColor({ path: rel('p2/x.py'), colors })).toBeUndefined();
  });
});

describe('shownWithin', () => {
  const isFiltered = createMatcher(['**/__init__.py']);
  const hidden: ReadonlySet<RelPath> = new Set([rel('p/raw')]);
  const base = { ancestor: rel('p'), isFiltered, hidden, showHidden: false };

  test('true when nothing on the way is filtered or hidden', () => {
    expect(shownWithin({ ...base, path: rel('p/staging/merge.py') })).toBe(true);
  });

  test('false when the path itself is filtered', () => {
    expect(shownWithin({ ...base, path: rel('p/staging/__init__.py') })).toBe(false);
  });

  test('false under a hidden folder, true while hidden items are shown', () => {
    expect(shownWithin({ ...base, path: rel('p/raw/store.py') })).toBe(false);
    expect(shownWithin({ ...base, path: rel('p/raw/store.py'), showHidden: true })).toBe(true);
  });

  test('the ancestor itself does not count', () => {
    expect(shownWithin({ ...base, ancestor: rel('p/raw'), path: rel('p/raw/store.py') })).toBe(true);
  });
});
