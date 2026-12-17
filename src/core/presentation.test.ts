import { describe, expect, test } from 'vitest';
import { entryLabels, sortChildren, type DirEntry } from './presentation';
import { rel } from './testHelpers';

describe('sortChildren', () => {
  test('folders first, then natural case-insensitive order', () => {
    const children: DirEntry[] = [
      { name: 'merge.py', isDirectory: false },
      { name: 'Stage.py', isDirectory: false },
      { name: 'raw', isDirectory: true },
      { name: 'staging', isDirectory: true },
      { name: 'file10.py', isDirectory: false },
      { name: 'file2.py', isDirectory: false },
    ];
    expect(sortChildren(children).map((c) => c.name)).toEqual([
      'raw',
      'staging',
      'file2.py',
      'file10.py',
      'merge.py',
      'Stage.py',
    ]);
  });

  test('does not mutate its input and keeps extra fields', () => {
    const children = [
      { name: 'b', isDirectory: false, tag: 1 },
      { name: 'a', isDirectory: false, tag: 2 },
    ];
    const sorted = sortChildren(children);
    expect(children.map((c) => c.name)).toEqual(['b', 'a']);
    expect(sorted.map((c) => c.tag)).toEqual([2, 1]);
  });
});

describe('entryLabels', () => {
  test('labels are basenames and have no description when unique', () => {
    const labels = entryLabels([
      { key: '1', path: rel('pipeline') },
      { key: '2', path: rel('staging') },
    ]);
    expect(labels.get('1')).toEqual({ label: 'pipeline' });
    expect(labels.get('2')).toEqual({ label: 'staging' });
  });

  test('entries that share a label get the relative path as description', () => {
    const labels = entryLabels([
      { key: '1', path: rel('pipeline') },
      { key: '2', path: rel('other/pipeline') },
    ]);
    expect(labels.get('1')).toEqual({ label: 'pipeline', description: 'pipeline' });
    expect(labels.get('2')).toEqual({ label: 'pipeline', description: 'other/pipeline' });
  });

  test('description is prefixed with the root name when given', () => {
    const labels = entryLabels([
      { key: '1', path: rel('pipeline'), rootName: 'zukan' },
      { key: '2', path: rel('x/pipeline'), rootName: 'other' },
    ]);
    expect(labels.get('1')?.description).toBe('zukan/pipeline');
    expect(labels.get('2')?.description).toBe('other/x/pipeline');
  });

  test('only the colliding entries get a description', () => {
    const labels = entryLabels([
      { key: '1', path: rel('a/pipeline') },
      { key: '2', path: rel('b/pipeline') },
      { key: '3', path: rel('raw') },
    ]);
    expect(labels.get('3')).toEqual({ label: 'raw' });
    expect(labels.get('1')?.description).toBe('a/pipeline');
  });
});
