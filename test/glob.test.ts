import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expandPatterns, hasGlob } from '../src/glob.js';
import { tempDir } from './helpers.js';

function tree(t: Parameters<typeof tempDir>[0], files: string[]): string {
  const dir = tempDir(t);
  for (const file of files) {
    mkdirSync(join(dir, file, '..'), { recursive: true });
    writeFileSync(join(dir, file), '');
  }
  return dir;
}

const files = [
  'train.jsonl', 'notes.txt', '.hidden.jsonl',
  'data/a.jsonl', 'data/b.jsonl', 'data/c.json', 'data/v1/d.jsonl', 'data/v1/deep/e.jsonl', 'data/drafts/f.jsonl',
  'other/g.jsonl', '.git/h.jsonl', 'node_modules/pkg/i.jsonl', 'data/.cache/j.jsonl',
];

test('* matches within one folder and ** matches any depth', (t) => {
  const dir = tree(t, files);
  assert.deepEqual(expandPatterns(['*.jsonl'], dir), ['train.jsonl']);
  assert.deepEqual(expandPatterns(['data/*.jsonl'], dir), ['data/a.jsonl', 'data/b.jsonl']);
  assert.deepEqual(expandPatterns(['data/**/*.jsonl'], dir), ['data/a.jsonl', 'data/b.jsonl', 'data/drafts/f.jsonl', 'data/v1/d.jsonl', 'data/v1/deep/e.jsonl']);
  assert.deepEqual(expandPatterns(['**/*.jsonl'], dir), ['data/a.jsonl', 'data/b.jsonl', 'data/drafts/f.jsonl', 'data/v1/d.jsonl', 'data/v1/deep/e.jsonl', 'other/g.jsonl', 'train.jsonl']);
  assert.deepEqual(expandPatterns(['data/*/*.jsonl'], dir), ['data/drafts/f.jsonl', 'data/v1/d.jsonl']);
  assert.deepEqual(expandPatterns(['./data/*.jsonl'], dir), ['data/a.jsonl', 'data/b.jsonl']);
});

test('?, [abc] and {a,b} are supported', (t) => {
  const dir = tree(t, files);
  assert.deepEqual(expandPatterns(['data/?.jsonl'], dir), ['data/a.jsonl', 'data/b.jsonl']);
  assert.deepEqual(expandPatterns(['data/[ac].json*'], dir), ['data/a.jsonl', 'data/c.json']);
  assert.deepEqual(expandPatterns(['data/[!a].jsonl'], dir), ['data/b.jsonl']);
  assert.deepEqual(expandPatterns(['data/*.{jsonl,json}'], dir), ['data/a.jsonl', 'data/b.jsonl', 'data/c.json']);
  assert.deepEqual(expandPatterns(['{data,other}/*.jsonl'], dir), ['data/a.jsonl', 'data/b.jsonl', 'other/g.jsonl']);
  // Alternatives that are plain names: the ones that exist.
  assert.deepEqual(expandPatterns(['data/{a,zzz}.jsonl'], dir), ['data/a.jsonl']);
});

test('hidden files, .git and node_modules are not matched by a wildcard', (t) => {
  const dir = tree(t, files);
  const all = expandPatterns(['**/*.jsonl', '**/*'], dir);
  for (const path of ['.hidden.jsonl', '.git/h.jsonl', 'node_modules/pkg/i.jsonl', 'data/.cache/j.jsonl']) assert.ok(!all.includes(path), path);
  // A dot written in the pattern matches a dot file.
  assert.deepEqual(expandPatterns(['.*.jsonl'], dir), ['.hidden.jsonl']);
  assert.deepEqual(expandPatterns(['data/.cache/*.jsonl'], dir), ['data/.cache/j.jsonl']);
});

test('a pattern starting with ! removes matches, whatever the order', (t) => {
  const dir = tree(t, files);
  assert.deepEqual(expandPatterns(['data/**/*.jsonl', '!data/drafts/**'], dir), ['data/a.jsonl', 'data/b.jsonl', 'data/v1/d.jsonl', 'data/v1/deep/e.jsonl']);
  assert.deepEqual(expandPatterns(['!data/v1/**', 'data/**/*.jsonl', '!**/b.jsonl'], dir), ['data/a.jsonl', 'data/drafts/f.jsonl']);
  assert.deepEqual(expandPatterns(['train.jsonl', 'data/a.jsonl', '!train.jsonl'], dir), ['data/a.jsonl']);
});

test('a plain path is kept as written, even when the file does not exist, and nothing is listed twice', (t) => {
  const dir = tree(t, files);
  assert.deepEqual(expandPatterns(['missing.jsonl', 'data/a.jsonl', 'data/*.jsonl'], dir), ['missing.jsonl', 'data/a.jsonl', 'data/b.jsonl']);
  assert.deepEqual(expandPatterns(['nothing/**/*.jsonl'], dir), []);
  assert.deepEqual(expandPatterns([], dir), []);
});

test('an absolute pattern gives absolute paths', (t) => {
  const dir = tree(t, files).replace(/\\/g, '/');
  assert.deepEqual(expandPatterns([`${dir}/data/*.jsonl`], '/'), [`${dir}/data/a.jsonl`, `${dir}/data/b.jsonl`]);
});

test('a linked file is matched and a linked folder is not followed', (t) => {
  const dir = tree(t, ['real/a.jsonl']);
  try {
    symlinkSync(join(dir, 'real', 'a.jsonl'), join(dir, 'link.jsonl'));
    symlinkSync(dir, join(dir, 'real', 'loop'));
    symlinkSync(join(dir, 'gone.jsonl'), join(dir, 'dangling.jsonl'));
  } catch {
    t.skip('symbolic links are not available here');
    return;
  }
  assert.deepEqual(expandPatterns(['**/*.jsonl'], dir), ['link.jsonl', 'real/a.jsonl']);
});

test('characters with a meaning in regular expressions are matched literally', (t) => {
  const dir = tree(t, ['a+b (1).jsonl', 'aab 1.jsonl', 'x.jsonl.bak']);
  assert.deepEqual(expandPatterns(['a+b (1).*'], dir), ['a+b (1).jsonl']);
  assert.deepEqual(expandPatterns(['*.jsonl'], dir), ['a+b (1).jsonl', 'aab 1.jsonl']);
  assert.equal(hasGlob('data/a.jsonl'), false);
  assert.equal(hasGlob('data/*.jsonl'), true);
});
