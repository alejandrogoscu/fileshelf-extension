import { describe, expect, test } from 'vitest';
import {
  classify,
  createMatcher,
  effectiveColor,
  excludeSettingPatterns,
  filesExcludePatterns,
  namePattern,
  type VisibilityRules,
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
  const rules: VisibilityRules = {
    isExcluded: createMatcher(['**/*.tmp']),
    isFiltered: createMatcher(['**/__init__.py']),
    shown: new Set<RelPath>(),
    hidden: new Set([rel('p/raw')]),
  };

  test('filtered by FileShelf is not shown, and shown dimmed with showHidden', () => {
    expect(classify({ entry: rel('p'), path: rel('p/__init__.py'), rules, showHidden: false })).toBe('notShown');
    expect(classify({ entry: rel('p'), path: rel('p/__init__.py'), rules, showHidden: true })).toBe('filteredShown');
  });

  test('excluded by files.exclude is never shown, not even when it is in shown', () => {
    expect(classify({ entry: rel('p'), path: rel('p/x.tmp'), rules, showHidden: true })).toBe('notShown');
    const shown: ReadonlySet<RelPath> = new Set([rel('p/x.tmp')]);
    expect(classify({ entry: rel('p'), path: rel('p/x.tmp'), rules: { ...rules, shown }, showHidden: true })).toBe('notShown');
  });

  test('shown overrides a FileShelf filter', () => {
    const shown: ReadonlySet<RelPath> = new Set([rel('p/__init__.py')]);
    expect(classify({ entry: rel('p'), path: rel('p/__init__.py'), rules: { ...rules, shown }, showHidden: false })).toBe('visible');
  });

  test('hidden wins over shown', () => {
    const both: ReadonlySet<RelPath> = new Set([rel('p/__init__.py')]);
    const withBoth = { ...rules, shown: both, hidden: both };
    expect(classify({ entry: rel('p'), path: rel('p/__init__.py'), rules: withBoth, showHidden: false })).toBe('notShown');
    expect(classify({ entry: rel('p'), path: rel('p/__init__.py'), rules: withBoth, showHidden: true })).toBe('hiddenShown');
  });

  test('a FileShelf filter wins over a manual hide', () => {
    const hidden: ReadonlySet<RelPath> = new Set([rel('p/__init__.py')]);
    expect(classify({ entry: rel('p'), path: rel('p/__init__.py'), rules: { ...rules, hidden }, showHidden: true })).toBe('filteredShown');
  });

  test('hidden by hand is shown dimmed when showHidden is on', () => {
    expect(classify({ entry: rel('p'), path: rel('p/raw'), rules, showHidden: true })).toBe('hiddenShown');
  });

  test('hidden by hand is not shown when showHidden is off', () => {
    expect(classify({ entry: rel('p'), path: rel('p/raw'), rules, showHidden: false })).toBe('notShown');
  });

  test('anything else is visible', () => {
    expect(classify({ entry: rel('p'), path: rel('p/cli.py'), rules, showHidden: false })).toBe('visible');
  });
});

describe('classify, inside a hidden or filtered folder', () => {
  const rules: VisibilityRules = {
    isExcluded: createMatcher(['**/*.tmp', '**/cache']),
    isFiltered: createMatcher(['**/__init__.py', '**/build']),
    shown: new Set<RelPath>(),
    hidden: new Set([rel('p/raw'), rel('p/build/sub')]),
  };
  const base = { entry: rel('p'), rules, showHidden: true };

  test.each([
    ['p/raw', 'hiddenShown'],
    ['p/raw/x.py', 'insideHidden'],
    ['p/raw/deep/x.py', 'insideHidden'],
    ['p/raw/__init__.py', 'insideHidden'], // Filtered on its own too: the folder decides.
    ['p/raw/x.tmp', 'notShown'], // files.exclude, never.
    ['p/raw/cache/x.py', 'notShown'], // files.exclude on a folder on the way, never.
    ['p/raw2/x.py', 'visible'], // Only shares a prefix.
    ['p/build', 'filteredShown'],
    ['p/build/x.js', 'insideFiltered'],
    ['p/build/sub/x.js', 'insideFiltered'], // The outermost one wins over a hidden folder further in.
  ])('%s is %s with showHidden', (path, expected) => {
    expect(classify({ ...base, path: rel(path) })).toBe(expected);
  });

  test.each(['p/raw/x.py', 'p/build/x.js'])('%s is not shown without showHidden', (path) => {
    expect(classify({ ...base, path: rel(path), showHidden: false })).toBe('notShown');
  });

  test('shown on a filtered folder brings back what it contains', () => {
    const shown: ReadonlySet<RelPath> = new Set([rel('p/build')]);
    expect(classify({ ...base, rules: { ...rules, shown }, path: rel('p/build/x.js') })).toBe('visible');
  });

  test('the entry itself, even hidden, does not count', () => {
    expect(classify({ ...base, entry: rel('p/raw'), path: rel('p/raw') })).toBe('visible');
    expect(classify({ ...base, entry: rel('p/raw'), path: rel('p/raw/x.py') })).toBe('visible');
  });
});

describe('namePattern', () => {
  test('matches the name in any folder', () => {
    expect(namePattern('__init__.py')).toBe('**/__init__.py');
  });

  test('escapes glob characters so only that exact name matches', () => {
    const brackets = createMatcher([namePattern('a[1].py')]);
    expect(brackets(rel('p/a[1].py'))).toBe(true);
    expect(brackets(rel('p/a1.py'))).toBe(false);

    const star = createMatcher([namePattern('*.md')]);
    expect(star(rel('p/*.md'))).toBe(true);
    expect(star(rel('p/x.md'))).toBe(false);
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
