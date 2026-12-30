import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { root } from './helpers.js';

const read = (path: string) => readFileSync(join(root, path), 'utf8');
const pkg = JSON.parse(read('package.json')) as { bin: Record<string, string> };

/** The one hook in .pre-commit-hooks.yaml: `key: value` lines, with no nesting. */
function hook(): Record<string, string> {
  const lines = read('.pre-commit-hooks.yaml').split('\n').filter((line) => line.trim() && !line.startsWith('#'));
  assert.equal(lines.filter((line) => line.startsWith('- ')).length, 1, 'one hook');
  return Object.fromEntries(lines.map((line) => {
    const match = /^[- ] ([a-z_]+): (.+)$/.exec(line);
    assert.ok(match, line);
    return [match[1], match[2]];
  }));
}

test('the pre-commit hook runs the package command on .jsonl files in any letter case', () => {
  const { id, entry, language, files } = hook();
  assert.equal(id, 'jsonl-dataset-checker');
  assert.equal(language, 'node');
  assert.ok(entry in pkg.bin, `${entry} is a command of the package`);
  // pre-commit matches `files` with Python's re.search; (?i) at the start is its case-insensitive flag.
  assert.ok(files.startsWith('(?i)'), files);
  const pattern = new RegExp(files.slice(4), 'i');
  for (const name of ['train.jsonl', 'data/a b/TRAIN.JSONL']) assert.match(name, pattern);
  for (const name of ['train.json', 'train.jsonl.gz', 'xjsonl', 'jsonl/readme.md']) assert.doesNotMatch(name, pattern);
});
