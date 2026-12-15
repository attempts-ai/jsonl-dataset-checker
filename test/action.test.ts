import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkJsonl } from '../src/index.js';
import { annotate, command, readInputs, stepSummary } from '../src/action.js';
import { UsageError } from '../src/cli.js';
import { actionEntry, jsonl, pair, root, runNode, tempDir } from './helpers.js';

const ESC = String.fromCharCode(27);
const action = (env: Record<string, string>, cwd = root) => runNode([actionEntry], { env, cwd });
const read = (path: string) => readFileSync(join(root, path), 'utf8');

// ---- The entry point, run the way action.yml runs it: `node dist/action.js` with JDC_* variables. ----

test('smoke: the entry point passes on the valid examples and writes its outputs', (t) => {
  const dir = tempDir(t);
  const output = join(dir, 'output');
  const summary = join(dir, 'summary');
  const run = action({ JDC_FILES: 'examples/*.jsonl\n!examples/broken.jsonl', GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary, GITHUB_WORKSPACE: root });
  assert.equal(run.code, 0, run.stdout + run.stderr);
  assert.equal(run.stderr, '');
  assert.deepEqual(run.stdout.trim().split('\n'), [
    'PASS  examples/chat.jsonl  (4 rows, 3 groups, format: chat messages, 0 problems)',
    'PASS  examples/input-expected.jsonl  (4 rows, 3 groups, format: input and expected output, 0 problems)',
    '2 checked, 0 failed, 0 problems.',
  ]);
  assert.equal(readFileSync(output, 'utf8'), 'files-checked=2\nfiles-failed=0\nproblems=0\n');
  assert.match(readFileSync(summary, 'utf8'), /\| examples\/chat\.jsonl \| Pass \| 4 \| 3 \| 0 \|/);
});

test('smoke: the broken example fails the step, with an annotation on the right file and line for each problem', (t) => {
  const dir = tempDir(t);
  const output = join(dir, 'output');
  const run = action({ JDC_FILES: 'examples/*.jsonl', JDC_MAX_ANNOTATIONS: '50', GITHUB_OUTPUT: output, GITHUB_WORKSPACE: root });
  assert.equal(run.code, 1, run.stdout + run.stderr);
  const lines = run.stdout.trim().split('\n');
  const errors = lines.filter((line) => line.startsWith('::error '));
  const expected = checkJsonl(read('examples/broken.jsonl'));
  assert.equal(errors.length, expected.problemCount);
  assert.equal(expected.problemCount, 11);
  expected.problems.forEach((problem, index) => {
    const place = problem.line === null ? 'file=examples/broken.jsonl,title=' : `file=examples/broken.jsonl,line=${problem.line},title=`;
    assert.ok(errors[index].startsWith(`::error ${place}JSONL dataset%3A `), errors[index]);
    assert.ok(errors[index].includes(`::${problem.row === null ? 'File' : `Row ${problem.row}`}: ${problem.message}. `), errors[index]);
  });
  assert.equal(errors[0], "::error file=examples/broken.jsonl,line=2,title=JSONL dataset%3A Invalid JSON::Row 2: Invalid JSON. JSON needs double quotes around field names and text. Replace the single quotes.");
  assert.ok(lines.includes('FAIL  examples/broken.jsonl  (9 rows, 2 groups, format: both formats in one file, 11 problems)'));
  assert.equal(lines.at(-1), '3 checked, 1 failed, 11 problems.');
  assert.equal(readFileSync(output, 'utf8'), 'files-checked=3\nfiles-failed=1\nproblems=11\n');
});

test('at most 10 problems are annotated by default; the rest are plain log lines', () => {
  const run = action({ JDC_FILES: 'examples/broken.jsonl' });
  assert.equal(run.code, 1);
  const lines = run.stdout.trim().split('\n');
  assert.equal(lines.filter((line) => line.startsWith('::error ')).length, 10);
  assert.ok(lines.some((line) => line.startsWith('  examples/broken.jsonl  File: Need at least 3 distinct group keys')));
  const none = action({ JDC_FILES: 'examples/broken.jsonl', JDC_MAX_ANNOTATIONS: '0' });
  assert.equal(none.code, 1);
  assert.doesNotMatch(none.stdout, /^::error/m);
  assert.match(none.stdout, /^ {2}examples\/broken\.jsonl:2 {2}Row 2: Invalid JSON\./m);
});

test('the inputs change the rules: field names, groups, extension, size and limits', (t) => {
  const dir = tempDir(t);
  writeFileSync(join(dir, 'tickets.ndjson'), jsonl({ ticket: 't1', prompt: 'Q', completion: 'A' }, { ticket: 't2', prompt: 'Q', completion: 'A' }));
  const base = { JDC_FILES: '*.ndjson', GITHUB_WORKSPACE: dir };
  assert.equal(action(base, dir).code, 1);
  const fields = { ...base, JDC_INPUT_FIELD: 'prompt', JDC_EXPECTED_FIELD: 'completion', JDC_GROUP_FIELD: 'ticket', JDC_ANY_EXTENSION: 'true' };
  const short = action(fields, dir);
  assert.equal(short.code, 1);
  assert.match(short.stdout, /::error file=tickets\.ndjson,title=JSONL dataset%3A Need at least 3 distinct group keys/);
  assert.equal(action({ ...fields, JDC_MIN_GROUPS: '2' }, dir).code, 0);
  assert.equal(action({ ...fields, JDC_GROUPS: 'false' }, dir).code, 0);
  assert.equal(action({ ...fields, JDC_GROUP_FIELD: '', JDC_GROUPS: 'false' }, dir).code, 0);
  const tiny = action({ ...fields, JDC_GROUPS: 'false', JDC_MAX_SIZE_MB: '0' }, dir);
  assert.equal(tiny.code, 1);
  assert.match(tiny.stdout, /Choose a non-empty JSONL dataset up to 0 MB\./);
  const capped = action({ ...base, JDC_MAX_PROBLEMS: '1' }, dir);
  assert.equal(capped.stdout.match(/^::error/gm)?.length, 1);
  assert.match(capped.stdout, /… and \d+ more in tickets\.ndjson\. Raise max-problems to list them\./);
});

test('exit code 2, with an error annotation, when no file matches or an input is wrong', () => {
  const cases: [Record<string, string>, RegExp][] = [
    [{ JDC_FILES: 'nothing/**/*.jsonl' }, /^::error title=JSONL dataset checker::No file matches: nothing\/\*\*\/\*\.jsonl$/m],
    [{}, /the "files" input is empty/],
    [{ JDC_FILES: '  \n# only a comment\n' }, /the "files" input is empty/],
    [{ JDC_FILES: 'examples/chat.jsonl', JDC_GROUPS: 'no' }, /groups must be true or false/],
    [{ JDC_FILES: 'examples/chat.jsonl', JDC_MIN_GROUPS: 'three' }, /min-groups must be a whole number/],
    [{ JDC_FILES: 'examples/chat.jsonl', JDC_MAX_SIZE_MB: '-1' }, /max-size-mb must be a whole number/],
    [{ JDC_FILES: 'examples/missing.jsonl' }, /^::error file=examples\/missing\.jsonl,title=JSONL dataset checker::Could not read examples\/missing\.jsonl: no such file$/m],
  ];
  for (const [env, message] of cases) {
    const run = action(env);
    assert.equal(run.code, 2, JSON.stringify(env));
    assert.match(run.stdout, message, JSON.stringify(env));
  }
});

test('annotation paths are relative to the repository when the step runs in a subfolder', (t) => {
  const dir = tempDir(t);
  mkdirSync(join(dir, 'ml', 'data'), { recursive: true });
  writeFileSync(join(dir, 'ml', 'data', 'bad.jsonl'), '{');
  const run = action({ JDC_FILES: 'data/*.jsonl', GITHUB_WORKSPACE: dir }, join(dir, 'ml'));
  assert.equal(run.code, 1);
  assert.match(run.stdout, /^::error file=ml\/data\/bad\.jsonl,line=1,title=/m);
  assert.match(run.stdout, /^FAIL {2}data\/bad\.jsonl/m);
});

test('text from a dataset cannot start a workflow command or reach the log unescaped', (t) => {
  const dir = tempDir(t);
  const key = `x\n::set-output name=a::b\r\n::error::x${ESC}[2J`;
  writeFileSync(join(dir, 'tricky.jsonl'), `${JSON.stringify({ [key]: 1 })}\n`);
  for (const annotations of ['10', '0']) {
    const run = action({ JDC_FILES: 'tricky.jsonl', JDC_MAX_ANNOTATIONS: annotations, GITHUB_WORKSPACE: dir }, dir);
    assert.equal(run.code, 1);
    const lines = run.stdout.trim().split('\n');
    // Every command line is one this action wrote: an error on tricky.jsonl.
    for (const line of lines.filter((text) => text.includes('::'))) {
      if (line.startsWith('::')) assert.match(line, /^::error file=tricky\.jsonl,(line=1,)?title=JSONL dataset%3A /);
    }
    assert.ok(!lines.some((line) => /^::(set-output|error::x)/.test(line)));
    assert.ok(!run.stdout.includes(ESC) && !run.stdout.includes('\r'));
    assert.ok(run.stdout.includes('x\\x0a::set-output name=a::b\\x0d\\x0a::error::x\\x1b[2J'));
  }
});

// ---- The pieces ----

test('workflow commands escape what GitHub requires', () => {
  assert.equal(command('error', { file: 'a.jsonl', line: 3, title: 'T' }, 'msg'), '::error file=a.jsonl,line=3,title=T::msg');
  assert.equal(command('error', { file: 'a,b:c.jsonl', line: undefined }, '100%\r\nnext'), '::error file=a%2Cb%3Ac.jsonl::100%25%0D%0Anext');
  assert.equal(command('error', {}, 'plain'), '::error::plain');
});

test('inputs are read from JDC_ variables; an empty one keeps the default', () => {
  assert.deepEqual(readInputs({ JDC_FILES: ' data/*.jsonl \n\n# comment\n!data/x.jsonl\n' }), {
    patterns: ['data/*.jsonl', '!data/x.jsonl'],
    fields: { input: '', expected: '', group: '' },
    options: { requireGroups: true, requireJsonlExtension: true, minGroups: undefined, maxProblems: undefined, maxFileBytes: undefined },
    annotations: 10,
  });
  const set = readInputs({ JDC_FILES: 'a', JDC_GROUPS: 'FALSE', JDC_ANY_EXTENSION: 'true', JDC_MAX_SIZE_MB: '200', JDC_MIN_GROUPS: '5', JDC_MAX_PROBLEMS: '7', JDC_MAX_ANNOTATIONS: '3', JDC_GROUP_FIELD: 'id' });
  assert.deepEqual(set.options, { requireGroups: false, requireJsonlExtension: false, minGroups: 5, maxProblems: 7, maxFileBytes: 200 * 1024 * 1024 });
  assert.deepEqual([set.annotations, set.fields.group], [3, 'id']);
  assert.throws(() => readInputs({}), UsageError);
});

test('annotations and the summary are built from the reports', () => {
  const reports = [{ file: 'a|b.jsonl', result: checkJsonl(jsonl(pair('a'), pair('b'), pair('c'))) }, { file: 'bad.jsonl', result: checkJsonl('{\n[]') }, { file: 'gone.jsonl', error: 'no such file' }];
  const lines = annotate(reports, 1, (file) => `repo/${file}`);
  assert.equal(lines.filter((line) => line.startsWith('::error file=repo/bad.jsonl,line=1,')).length, 1);
  assert.equal(lines.filter((line) => line.startsWith('  bad.jsonl')).length, 2);
  assert.ok(lines.includes('::error file=repo/gone.jsonl,title=JSONL dataset checker::Could not read gone.jsonl: no such file'));
  const summary = stepSummary(reports);
  assert.match(summary, /\| a&#124;b\.jsonl \| Pass \| 3 \| 3 \| 0 \|/);
  assert.match(summary, /\| bad\.jsonl \| Fail \| 2 \| 0 \| 3 \|/);
  assert.match(summary, /\| gone\.jsonl \| Could not be read \|/);
});

// ---- action.yml and the example workflow in the README ----

/** The inputs declared in action.yml: the two-space-indented keys under `inputs:`. */
function declaredInputs(): string[] {
  const block = read('action.yml').split(/^inputs:\n/m)[1].split(/^\S/m)[0];
  return [...block.matchAll(/^ {2}([a-z-]+):$/gm)].map((match) => match[1]);
}

test('action.yml passes every declared input to the entry point, and the entry point reads nothing else', () => {
  const yml = read('action.yml');
  const inputs = declaredInputs();
  assert.deepEqual(inputs, ['files', 'input-field', 'expected-field', 'group-field', 'groups', 'min-groups', 'max-size-mb', 'any-extension', 'max-problems', 'max-annotations']);
  const source = read('src/action.ts');
  const readNames = new Set([...source.matchAll(/(?:input|flag|whole)\(env, '([A-Z_]+)'/g)].map((match) => match[1]));
  for (const name of inputs) {
    const variable = name.toUpperCase().replace(/-/g, '_');
    assert.ok(yml.includes(`JDC_${variable}: \${{ inputs.${name} }}`), name);
    assert.ok(readNames.has(variable), `${name} is read`);
  }
  assert.equal(readNames.size, inputs.length);
  assert.match(yml, /using: composite/);
  assert.match(yml, /run: node "\$GITHUB_ACTION_PATH\/dist\/action\.js"/);
  // No third-party action is used.
  assert.doesNotMatch(yml, /^\s*-?\s*uses:/m);
  for (const output of ['files-checked', 'files-failed', 'problems']) assert.ok(yml.includes(`value: \${{ steps.check.outputs.${output} }}`), output);
});

/** The `with:` block of the step that uses this action in the README's example workflow. */
function readmeWorkflowInputs(): Record<string, string> {
  const workflow = [...read('README.md').matchAll(/```yaml\n([\s\S]*?)```/g)].map((match) => match[1]).find((text) => text.includes('uses: attempts-ai/jsonl-dataset-checker@'));
  assert.ok(workflow, 'the README has an example workflow');
  // No version tag exists yet, so @v0 would fail to resolve for anyone who copies the example.
  assert.match(workflow, /uses: attempts-ai\/jsonl-dataset-checker@main\n/);
  const lines = workflow.split('\n');
  const start = lines.findIndex((line) => line.includes('uses: attempts-ai/jsonl-dataset-checker@'));
  assert.equal(lines[start + 1].trim(), 'with:');
  const indent = lines[start + 1].indexOf('with:') + 2;
  const inputs: Record<string, string> = {};
  let current = '';
  for (const line of lines.slice(start + 2)) {
    if (line.trim() === '' || line.search(/\S/) < indent) break;
    const key = /^ +([a-z-]+): ?(.*)$/.exec(line);
    if (line.search(/\S/) === indent && key) {
      current = key[1];
      inputs[current] = key[2] === '|' ? '' : key[2];
    } else {
      inputs[current] += `${line.trim()}\n`;
    }
  }
  return inputs;
}

test('the example workflow in the README uses only declared inputs and runs as written', (t) => {
  const inputs = readmeWorkflowInputs();
  assert.deepEqual(Object.keys(inputs), ['files', 'group-field']);
  for (const name of Object.keys(inputs)) assert.ok(declaredInputs().includes(name), name);
  assert.equal(inputs.files, 'data/**/*.jsonl\n!data/drafts/**\n');

  // A repository laid out as the workflow expects: datasets under data/, an unfinished one under data/drafts/.
  const dir = tempDir(t);
  mkdirSync(join(dir, 'data', 'support', 'drafts'), { recursive: true });
  mkdirSync(join(dir, 'data', 'drafts'), { recursive: true });
  copyFileSync(join(root, 'examples/chat.jsonl'), join(dir, 'data', 'chat.jsonl'));
  copyFileSync(join(root, 'examples/input-expected.jsonl'), join(dir, 'data', 'support', 'pairs.jsonl'));
  copyFileSync(join(root, 'examples/broken.jsonl'), join(dir, 'data', 'drafts', 'wip.jsonl'));
  const env = Object.fromEntries(Object.entries(inputs).map(([name, value]) => [`JDC_${name.toUpperCase().replace(/-/g, '_')}`, value]));
  const passing = action({ ...env, GITHUB_WORKSPACE: dir }, dir);
  assert.equal(passing.code, 0, passing.stdout);
  assert.match(passing.stdout, /^PASS {2}data\/chat\.jsonl/m);
  assert.match(passing.stdout, /^PASS {2}data\/support\/pairs\.jsonl/m);
  assert.doesNotMatch(passing.stdout, /wip\.jsonl/);
  assert.match(passing.stdout, /2 checked, 0 failed, 0 problems\./);

  // The same workflow fails once a broken file is outside drafts.
  copyFileSync(join(root, 'examples/broken.jsonl'), join(dir, 'data', 'support', 'new.jsonl'));
  const failing = action({ ...env, GITHUB_WORKSPACE: dir }, dir);
  assert.equal(failing.code, 1);
  assert.match(failing.stdout, /^::error file=data\/support\/new\.jsonl,line=2,title=/m);
});

test('the CI workflow tests Node 18, 20 and 22 and runs the action on the examples', () => {
  const ci = read('.github/workflows/ci.yml');
  assert.match(ci, /node: \[18, 20, 22\]/);
  assert.match(ci, /run: npm test/);
  assert.match(ci, /uses: \.\/\n/);
  const used = [...ci.matchAll(/uses: (\S+)/g)].map((match) => match[1].split('@')[0]);
  assert.deepEqual([...new Set(used)].sort(), ['./', 'actions/checkout', 'actions/setup-node']);
  // The number the workflow asserts is the number of problems in the broken example.
  assert.match(ci, new RegExp(`test "\\$PROBLEMS" = "${checkJsonl(read('examples/broken.jsonl')).problemCount}"`));
});
