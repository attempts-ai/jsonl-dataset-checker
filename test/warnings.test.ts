import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { MAX_WARNING_LINES, checkFile, checkJsonl } from '../src/index.js';
import { annotate } from '../src/action.js';
import { actionEntry, cli, jsonl, pair, root, runNode, tempDir } from './helpers.js';

// A warning marks rows that pass every rule but would teach the wrong thing. It never changes the verdict or the exit code.

const turn = [{ role: 'user', content: 'Hi' }, { role: 'assistant', content: 'Hello' }];
const mixed = jsonl('', pair('a'), pair('b', { expected: { total: 1 } }), pair('c', { input: ['x'] }), pair('d', { expected: '{"total": 1}' }));

test('a bare JSON object or list in input or expected is a warning, and the file is still accepted', () => {
  const result = checkJsonl(mixed);
  assert.equal(result.accepted, true);
  assert.equal(result.problemCount, 0);
  assert.equal(result.warnings.length, 1);
  const [warning] = result.warnings;
  assert.deepEqual([warning.rows, warning.lines], [2, [3, 4]]);
  assert.match(warning.message, /^'input' or 'expected' holds a bare JSON object or list$/);
  assert.match(warning.fix, /json\.dumps/);
  assert.match(checkJsonl(jsonl(pair('a', { answer: [1] })), { expected: 'answer' }).warnings[0].message, /'input' or 'answer'/);
});

test('ordinary rows, chat rows and refused files without such rows have no warning', () => {
  const clean = ['', jsonl(pair('a'), pair('b'), pair('c')), jsonl(pair('a', { input: '' }), '[1]', '{', pair('b', { expected: 5 })),
    jsonl({ document_id: 'a', messages: turn, expected: { a: 1 }, tools: [{ type: 'function' }] }),
    ...['chat', 'input-expected', 'broken'].map((name) => readFileSync(join(root, `examples/${name}.jsonl`), 'utf8'))];
  for (const text of clean) assert.deepEqual(checkJsonl(text).warnings, [], text.slice(0, 60));
  assert.deepEqual(checkFile('data.jsonl', 0, () => { throw new Error('read'); }).warnings, []);
});

test('every row is counted and the first lines are kept, and a long list does not use up the problem limit', () => {
  const text = jsonl(...Array.from({ length: 1234 }, (_, index) => pair(`g${index}`, { expected: { index } })), '{');
  const result = checkJsonl(text, undefined, { maxProblems: 1 });
  assert.deepEqual([result.warnings[0].rows, result.warnings[0].lines], [1234, [1, 2, 3, 4, 5]]);
  assert.equal(MAX_WARNING_LINES, 5);
  assert.deepEqual([result.problemCount, result.truncated], [1, false]);
});

test('the command prints the warning, exits 0 and adds it to --json; a file without one prints as before', (t) => {
  const dir = tempDir(t);
  writeFileSync(join(dir, 'data.jsonl'), mixed);
  const run = cli(['data.jsonl'], { cwd: dir });
  assert.equal(run.code, 0);
  assert.match(run.stdout, /^PASS {2}data\.jsonl\n {6}4 rows, 4 groups, format: input and expected output, 0 problems, 1 warning\n\n {2}data\.jsonl:3 {2}warning {2}'input' or 'expected' holds a bare JSON object or list: 2 rows \(lines 3, 4\)\n {6}\S/);
  const json = JSON.parse(cli(['data.jsonl', '--json'], { cwd: dir }).stdout);
  assert.equal(json.ok, true);
  assert.deepEqual(json.files[0].warnings[0].lines, [3, 4]);
  assert.doesNotMatch(cli(['examples/chat.jsonl']).stdout, /warning/);
  writeFileSync(join(dir, 'bad.jsonl'), `${mixed}\n{`);
  assert.equal(cli(['bad.jsonl'], { cwd: dir }).code, 1);
});

test('control characters in a field name are shown as text in the warning', (t) => {
  const dir = tempDir(t);
  const field = `a${String.fromCharCode(27)}[2J`;
  writeFileSync(join(dir, 'data.jsonl'), jsonl(pair('a', { [field]: {} })));
  const run = cli(['data.jsonl', '--no-groups', '--expected-field', field], { cwd: dir });
  assert.equal(run.code, 0);
  assert.ok(!run.stdout.includes(String.fromCharCode(27)) && run.stdout.includes('a\\x1b[2J'), run.stdout);
});

test('the Action marks the first such row as a warning and the step still passes', (t) => {
  const dir = tempDir(t);
  writeFileSync(join(dir, 'data.jsonl'), mixed);
  const env = { JDC_FILES: 'data.jsonl', GITHUB_WORKSPACE: dir };
  const run = runNode([actionEntry], { cwd: dir, env });
  assert.equal(run.code, 0, run.stdout);
  const marks = run.stdout.split('\n').filter((line) => line.startsWith('::'));
  assert.equal(marks.length, 1);
  assert.match(marks[0], /^::warning file=data\.jsonl,line=3,title=JSONL dataset%3A 'input' or 'expected' holds a bare JSON object or list::2 rows \(lines 3, 4\)\. /);
  // No annotations asked for: a plain log line instead. Warnings do not take the place of errors either.
  const none = runNode([actionEntry], { cwd: dir, env: { ...env, JDC_MAX_ANNOTATIONS: '0' } });
  assert.doesNotMatch(none.stdout, /^::/m);
  assert.match(none.stdout, /^ {2}data\.jsonl:3 {2}Warning: /m);
  const both = annotate([{ file: 'x.jsonl', result: checkJsonl(`${mixed}\n{`) }], 1, (file) => file);
  assert.deepEqual(both.filter((line) => line.startsWith('::')).map((line) => line.split(' ')[0]), ['::error', '::warning']);
});

test('the README says what the warning is and that it does not fail a run', () => {
  const readme = readFileSync(join(root, 'README.md'), 'utf8');
  assert.match(readme, /warnings: \{/);
  assert.match(readme, /A warning does not change the exit code/);
  assert.doesNotMatch(readme, /A bare object in `expected` passes; see/);
});
