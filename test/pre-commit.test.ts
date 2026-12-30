import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cli, root, tempDir } from './helpers.js';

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

/** The .pre-commit-config.yaml example in the README. */
function readmeConfig(): string {
  const config = [...read('README.md').matchAll(/```yaml\n([\s\S]*?)```/g)].map((match) => match[1]).find((text) => text.includes('repo: https://github.com/attempts-ai/jsonl-dataset-checker'));
  assert.ok(config, 'the README has a pre-commit example');
  return config;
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

test('the README pre-commit example names the hook and pins a full commit, since no version tag exists', () => {
  const config = readmeConfig();
  assert.match(config, new RegExp(`- id: ${hook().id}\n`));
  assert.match(config, /^ {4}rev: [0-9a-f]{40}\b/m);
});

test('the arguments in the README pre-commit example work with file names added after them', (t) => {
  const args = /args: \[(.*)\]/.exec(readmeConfig());
  assert.ok(args, 'the example passes arguments');
  const flags = args[1].split(',').map((arg) => arg.trim());
  const dir = tempDir(t);
  writeFileSync(join(dir, 'good.jsonl'), '{"messages":[{"role":"user","content":"Hi"},{"role":"assistant","content":"Hello"}]}\n');
  copyFileSync(join(root, 'examples/broken.jsonl'), join(dir, 'broken.jsonl'));
  assert.equal(cli([...flags, 'good.jsonl'], { cwd: dir }).code, 0);
  assert.equal(cli([...flags, 'good.jsonl', 'broken.jsonl'], { cwd: dir }).code, 1);
});
