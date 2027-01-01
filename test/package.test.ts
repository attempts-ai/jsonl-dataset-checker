import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { CHECKER_MESSAGES, checkJsonl } from '../src/index.js';
import { USAGE } from '../src/cli.js';
import { cli, root, runNode, tempDir } from './helpers.js';

const read = (path: string) => readFileSync(join(root, path), 'utf8');
const pkg = JSON.parse(read('package.json')) as Record<string, any>;
const sources = readdirSync(join(root, 'src')).filter((name) => name.endsWith('.ts'));

// ---- The examples (the counterpart of the starter templates on the browser version) ----

test('the two valid examples pass with the default field names, one per format, and show grouping', () => {
  for (const [file, format] of [['examples/input-expected.jsonl', 'input-expected'], ['examples/chat.jsonl', 'chat']] as const) {
    const text = read(file);
    const result = checkJsonl(text);
    assert.equal(result.accepted, true, file);
    assert.equal(result.format, format, file);
    assert.ok(result.rows >= 4 && result.groups >= 3, file);
    assert.ok(result.groups < result.rows, `${file}: one group has more than one row`);
    assert.ok(text.endsWith('\n'), file);
  }
});

test('the input and expected example writes JSON answers as text, because a trainer may turn a bare object into invalid JSON', () => {
  const answers = read('examples/input-expected.jsonl').trim().split('\n').map((line) => (JSON.parse(line) as { expected: unknown }).expected);
  assert.ok(answers.every((answer) => typeof answer === 'string'));
  const json = answers.filter((answer) => (answer as string).startsWith('{'));
  assert.equal(json.length, 3);
  for (const answer of json) assert.deepEqual(Object.keys(JSON.parse(answer as string)), ['vendor', 'due', 'total', 'currency']);
});

test('the broken example has one problem of each kind the row rules report', () => {
  const result = checkJsonl(read('examples/broken.jsonl'));
  assert.equal(result.accepted, false);
  const found = new Set(result.problems.map((problem) => problem.message));
  for (const message of [CHECKER_MESSAGES.invalidJson, CHECKER_MESSAGES.notObject, CHECKER_MESSAGES.lastAssistant, CHECKER_MESSAGES.role, CHECKER_MESSAGES.groups,
    "missing group key 'document_id'", "missing or empty 'input'", "missing or empty 'expected'", "missing or empty 'assistant content or tool_calls'"]) {
    assert.ok(found.has(message), message);
  }
  // A blank line in it makes row and line numbers differ.
  assert.ok(result.problems.some((problem) => problem.row !== null && problem.row !== problem.line));
});

test('the examples are small and are the only data files in the project', () => {
  const names = readdirSync(join(root, 'examples')).sort();
  assert.deepEqual(names, ['broken.jsonl', 'chat.jsonl', 'input-expected.jsonl']);
  for (const name of names) assert.ok(statSync(join(root, 'examples', name)).size < 4096, name);
});

// ---- The README ----

test('the rules table in the README covers every check', () => {
  const readme = read('README.md');
  for (const needle of ['.jsonl', 'UTF-8', '50 MB', 'Blank lines', 'JSON object', 'document_id', '`input`', '`expected`', '`messages`', '`system`', '`user`', '`assistant`', '`tool`', '`tool_calls`', '`tools`', '3 distinct', 'byte order mark', "Attempts' rules by default"]) {
    assert.ok(readme.includes(needle), needle);
  }
  // Every option the help lists is in the README.
  for (const flag of USAGE.match(/--[a-z-]+/g) ?? []) assert.ok(readme.includes(flag), flag);
});

test('the sample output in the README is what the command prints', () => {
  const block = /```console\n\$ npx github:attempts-ai\/jsonl-dataset-checker (.*)\n([\s\S]*?)```/.exec(read('README.md'));
  assert.ok(block, 'the README has a sample');
  const run = cli(block[1].split(' '));
  assert.equal(run.code, 1);
  assert.equal(block[2], run.stdout);
});

test('every npx command in the README runs from GitHub, because the package is not on the npm registry', () => {
  const commands = read('README.md').match(/\bnpx (?:--yes )?\S+/g) ?? [];
  assert.ok(commands.length > 0);
  for (const command of commands) assert.match(command, /^npx (?:--yes )?github:attempts-ai\/jsonl-dataset-checker`?$/);
});

test('the Python script in the README turns bare JSON answers into text and leaves everything else as it was', (t) => {
  const script = /```python\n([\s\S]*?)```/.exec(read('README.md'));
  assert.ok(script, 'the README has the script');
  const dir = tempDir(t);
  const rows = [
    { document_id: 'a', input: 'Café bill', expected: { paid: true, po: null, shop: 'Café' } },
    { document_id: 'b', input: 'Items?', expected: ['x', 'y'] },
    { document_id: 'c', input: 'Paid?', expected: 'No.' },
    { document_id: 'd', messages: [{ role: 'user', content: 'Hi' }, { role: 'assistant', content: 'Hello' }] },
  ];
  writeFileSync(join(dir, 'data.jsonl'), rows.map((row) => JSON.stringify(row)).join('\n\n') + '\n');
  const run = spawnSync(process.platform === 'win32' ? 'python' : 'python3', ['-'], { cwd: dir, input: script[1], encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  const text = readFileSync(join(dir, 'data-text.jsonl'), 'utf8');
  assert.equal(checkJsonl(text).accepted, true);
  const [first, second, ...rest] = text.trim().split('\n').map((line) => JSON.parse(line) as Record<string, unknown>);
  assert.equal(first.expected, '{"paid": true, "po": null, "shop": "Café"}');
  assert.equal(second.expected, '["x", "y"]');
  assert.deepEqual(rest, rows.slice(2));
});

test('the library examples in the README run and print what their comments say', () => {
  const blocks = [...read('README.md').matchAll(/```js\n([\s\S]*?)```/g)].map((match) => match[1]);
  assert.equal(blocks.length, 2);
  blocks.forEach((code, index) => {
    // The examples import the package by name, which Node resolves to this folder from a file inside it.
    const file = join(root, '.test-build', `readme-example-${index}.mjs`);
    writeFileSync(file, code);
    const run = runNode([file]);
    assert.equal(run.code, 0, run.stderr);
    const expected = [...code.matchAll(/console\.log\(.*\); \/\/ (.*)$/gm)].map((match) => match[1]);
    assert.ok(expected.length > 0);
    assert.deepEqual(run.stdout.trim().split('\n'), expected);
  });
});

test('the README opens by naming Attempts, so summaries of the repository say who makes it', () => {
  const firstParagraph = read('README.md').split('\n\n')[1];
  assert.match(firstParagraph, /^A fine-tuning dataset checker from Attempts \(attempts\.ai\)/);
});

test('the README links Attempts once and the browser version once, with no price, provider name or sales language', () => {
  const readme = read('README.md');
  assert.deepEqual(readme.match(/https:\/\/attempts\.ai[^\s)]*/g), ['https://attempts.ai/', 'https://attempts.ai/tools/jsonl-dataset-checker/']);
  assert.match(readme, /## Made by Attempts/);
  const copy = [readme, read('CHANGELOG.md'), read('CONTRIBUTING.md'), read('action.yml'), read('package.json'), ...sources.map((name) => read(`src/${name}`)), ...readdirSync(join(root, 'examples')).map((name) => read(`examples/${name}`))].join('\n');
  assert.doesNotMatch(copy, /[$€£]\s?\d/);
  assert.doesNotMatch(copy, /\bper (1M|million) tokens\b|\bper (active )?GPU hour\b/i);
  assert.doesNotMatch(copy, /fireworks|firectl|together ai|togetherai|azure|foundry|openai|bedrock|vertex|predibase|sagemaker|replicate|stripe|supabase|vercel|cloud run|tuneworks/i);
  assert.doesNotMatch(copy, /markup|\bSLA\b|\bSSO\b|uptime|testimonial|customers trust|\bguarantee[sd]?\b|trusted by|used by \d|\d+[k+]? (users|teams|downloads|stars)/i);
  assert.doesNotMatch(copy, /\bbest\b|leading|world-class|cutting-edge|revolutionary|seamless|powerful|effortless|blazing|lightning|supercharge|game-chang/i);
  // The README says the place you train has the last word.
  assert.match(readme, /has the last word/);
});

// ---- The code ----

test('the checks have no imports, and nothing in the package can make a network request', () => {
  assert.doesNotMatch(read('src/index.ts'), /^\s*import\s|\brequire\s*\(|\bimport\s*\(/m);
  const allowed = new Set(['node:fs', 'node:fs/promises', 'node:path', 'node:url']);
  for (const name of sources) {
    const code = read(`src/${name}`);
    for (const [, from] of code.matchAll(/from '([^']+)'/g)) assert.ok(from.startsWith('./') || allowed.has(from), `${name} imports ${from}`);
    assert.doesNotMatch(code, /\bfetch\s*\(|XMLHttpRequest|WebSocket|node:https?|node:net|node:dgram|node:child_process|node:tls|\beval\s*\(|new Function/, name);
  }
});

test('the package has no runtime dependencies, runs on Node 18 and exposes the library, the Node entry and the command', () => {
  assert.equal(pkg.name, 'jsonl-dataset-checker');
  assert.equal(pkg.version, '0.1.0');
  assert.equal(pkg.license, 'MIT');
  assert.equal(pkg.type, 'module');
  assert.equal(pkg.dependencies, undefined);
  assert.equal(pkg.peerDependencies, undefined);
  assert.equal(pkg.optionalDependencies, undefined);
  assert.deepEqual(Object.keys(pkg.devDependencies).sort(), ['@types/node', 'typescript']);
  assert.equal(pkg.engines.node, '>=18');
  assert.equal(pkg.repository.url, 'git+https://github.com/attempts-ai/jsonl-dataset-checker.git');
  assert.deepEqual(pkg.bin, { 'jsonl-dataset-checker': 'bin/jsonl-dataset-checker.js' });
  assert.deepEqual(pkg.exports['.'], { types: './dist/index.d.ts', default: './dist/index.js' });
  assert.deepEqual(pkg.exports['./node'], { types: './dist/node.d.ts', default: './dist/node.js' });
  for (const entry of [pkg.bin['jsonl-dataset-checker'], pkg.main, pkg.types, pkg.exports['.'].default, pkg.exports['.'].types, pkg.exports['./node'].default, pkg.exports['./node'].types]) {
    assert.ok(existsSync(join(root, entry)), entry);
  }
  assert.match(read('bin/jsonl-dataset-checker.js'), /^#!\/usr\/bin\/env node\n/);
  assert.match(read('LICENSE'), /^MIT License\n\nCopyright \(c\) 2026 Attempts\n/);
  assert.match(read('CHANGELOG.md'), /## \[0\.1\.0\]/);
});

test('the published library is the tested one: the built entry points give the same result as the source', async () => {
  const built = await import(new URL('../../dist/index.js', import.meta.url).href) as typeof import('../src/index.js');
  const node = await import(new URL('../../dist/node.js', import.meta.url).href) as typeof import('../src/node.js');
  for (const file of ['examples/broken.jsonl', 'examples/chat.jsonl', 'examples/input-expected.jsonl']) {
    assert.deepEqual(built.checkJsonl(read(file)), checkJsonl(read(file)), file);
    assert.deepEqual(await node.checkPath(join(root, file)), { ...checkJsonl(read(file)) }, file);
  }
  assert.deepEqual(Object.keys(built).sort(), ['CHECKER_MESSAGES', 'DEFAULT_FIELDS', 'MAX_FILE_BYTES', 'MAX_PROBLEMS_SHOWN', 'MAX_WARNING_LINES', 'MIN_GROUPS', 'ROLES', 'checkFile', 'checkJsonl', 'createFileCheck', 'decodeUtf8', 'encodingProblem', 'fileProblems', 'problemLocation', 'resolveFields', 'summaryLines']);
  assert.deepEqual(Object.keys(node).filter((name) => !(name in built)).sort(), ['checkPath', 'checkStream']);
});

test('the npm tarball holds the built library, the command, the README, the licence and the changelog, and nothing else', () => {
  // --ignore-scripts: the build is not run again here, so dist/ is not rewritten under the other tests.
  const run = spawnSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: root, encoding: 'utf8', shell: process.platform === 'win32' });
  assert.equal(run.status, 0, run.stderr);
  const [packed] = JSON.parse(run.stdout) as { files: { path: string; size: number }[] }[];
  assert.deepEqual(packed.files.map((file) => file.path).sort(), [
    'CHANGELOG.md', 'LICENSE', 'README.md', 'bin/jsonl-dataset-checker.js',
    'dist/cli.d.ts', 'dist/cli.js', 'dist/format.d.ts', 'dist/format.js', 'dist/glob.d.ts', 'dist/glob.js',
    'dist/index.d.ts', 'dist/index.js', 'dist/node.d.ts', 'dist/node.js', 'dist/version.d.ts', 'dist/version.js', 'package.json',
  ]);
  for (const file of packed.files) assert.ok(file.size < 32 * 1024, `${file.path} is ${file.size} bytes`);
});
