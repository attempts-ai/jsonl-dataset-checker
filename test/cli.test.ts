import { test } from 'node:test';
import assert from 'node:assert/strict';
import { closeSync, mkdirSync, openSync, readFileSync, statSync, truncateSync, writeFileSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { CHECKER_MESSAGES, MAX_FILE_BYTES, checkFile, checkJsonl } from '../src/index.js';
import { EXIT_OK, EXIT_PROBLEMS, EXIT_USAGE, UsageError, parseArgs } from '../src/cli.js';
import { formatReport, printable, wantsColor } from '../src/format.js';
import { bin, cli, jsonl, pair, root, runNode, tempDir } from './helpers.js';

const valid = jsonl(pair('a'), pair('b'), pair('c'));
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version as string;
type JsonOut = { version: string; ok: boolean; files: { file: string; ok: boolean; error?: string; rows: number; format: string; groups: number; problemCount: number; truncated: boolean; accepted: boolean; problems: { row: number | null; line: number | null; message: string; fix: string }[] }[] };
const json = (text: string) => JSON.parse(text) as JsonOut;
const ESC = '\u001b';

test('exit code 0 when every file passes', () => {
  const run = cli(['examples/input-expected.jsonl', 'examples/chat.jsonl']);
  assert.equal(run.code, EXIT_OK);
  assert.equal(run.stderr, '');
  assert.match(run.stdout, /^PASS {2}examples\/input-expected\.jsonl\n {6}4 rows, 3 groups, format: input and expected output, 0 problems\n/);
  assert.match(run.stdout, /PASS {2}examples\/chat\.jsonl\n {6}4 rows, 3 groups, format: chat messages, 0 problems\n/);
  assert.match(run.stdout, /\n2 files checked: 2 passed\.\n$/);
});

test('exit code 1 when a file has problems, with the file, line, row, message and fix of each', () => {
  const run = cli(['examples/broken.jsonl']);
  assert.equal(run.code, EXIT_PROBLEMS);
  assert.equal(run.stderr, '');
  assert.match(run.stdout, /^FAIL {2}examples\/broken\.jsonl\n {6}9 rows, 2 groups, format: both formats in one file, 11 problems\n/);
  // Line 3 of the file is blank, so from line 4 on the row number is one less than the line number.
  assert.match(run.stdout, /\n {2}examples\/broken\.jsonl:2 {2}row 2 {2}Invalid JSON\n {6}JSON needs double quotes/);
  assert.match(run.stdout, /\n {2}examples\/broken\.jsonl:4 {2}row 3 {2}Invalid JSON\n/);
  assert.match(run.stdout, /\n {2}examples\/broken\.jsonl:6 {2}row 5 {2}missing group key 'document_id'\n/);
  assert.match(run.stdout, /\n {2}examples\/broken\.jsonl {2}file {2}Need at least 3 distinct group keys to create train\/val\/test splits\n {6}Found 2 distinct/);
  // One file: no totals line.
  assert.doesNotMatch(run.stdout, /files? checked/);
  // What is printed is what the library finds.
  const expected = checkJsonl(readFileSync(join(root, 'examples/broken.jsonl'), 'utf8'));
  assert.equal(run.stdout.match(/^ {2}examples\/broken\.jsonl/gm)?.length, expected.problemCount);
});

test('one failing file among passing ones fails the run and the totals say how many', () => {
  const run = cli(['examples/chat.jsonl', 'examples/broken.jsonl', 'examples/input-expected.jsonl']);
  assert.equal(run.code, EXIT_PROBLEMS);
  assert.match(run.stdout, /\n3 files checked: 2 passed, 1 failed\.\n$/);
  // Files are reported in the order given.
  assert.ok(run.stdout.indexOf('examples/chat.jsonl') < run.stdout.indexOf('FAIL  examples/broken.jsonl'));
});

test('exit code 2 for a usage error, with the reason on standard error and nothing on standard output', () => {
  const bad: [string[], RegExp][] = [
    [[], /no file given/],
    [['--bogus', 'examples/chat.jsonl'], /unknown option --bogus/],
    [['-x', 'examples/chat.jsonl'], /unknown option -x/],
    [['examples/chat.jsonl', '--max-problems'], /--max-problems needs a value/],
    [['examples/chat.jsonl', '--max-problems', 'many'], /--max-problems needs a whole number/],
    [['examples/chat.jsonl', '--max-problems=-1'], /--max-problems needs a whole number/],
    [['examples/chat.jsonl', '--min-groups', '1.5'], /--min-groups needs a whole number/],
    [['examples/chat.jsonl', '--max-size', 'big'], /--max-size needs a size/],
    [['examples/chat.jsonl', '--input-field', ''], /--input-field needs a field name/],
    [['examples/chat.jsonl', '--json=yes'], /--json does not take a value/],
    [['-', '-'], /can be given once/],
  ];
  for (const [args, message] of bad) {
    const run = cli(args);
    assert.equal(run.code, EXIT_USAGE, args.join(' '));
    assert.match(run.stderr, message, args.join(' '));
    assert.equal(run.stdout, '', args.join(' '));
  }
});

test('exit code 2 for a file that cannot be read, and the other files are still checked', (t) => {
  const dir = tempDir(t);
  const missing = cli(['nope.jsonl', 'examples/broken.jsonl', 'examples/chat.jsonl']);
  assert.equal(missing.code, EXIT_USAGE);
  assert.match(missing.stdout, /^ERROR nope\.jsonl\n {6}no such file\n/);
  assert.match(missing.stdout, /FAIL {2}examples\/broken\.jsonl/);
  assert.match(missing.stdout, /\n3 files checked: 1 passed, 1 failed, 1 could not be read\.\n$/);
  const folder = cli([dir]);
  assert.equal(folder.code, EXIT_USAGE);
  assert.match(folder.stdout, /this is a folder, not a file/);
  const asJson = json(cli(['--json', 'nope.jsonl', 'examples/chat.jsonl']).stdout);
  assert.deepEqual(asJson.files.map((file) => [file.file, file.ok, file.error]), [['nope.jsonl', false, 'no such file'], ['examples/chat.jsonl', true, undefined]]);
  assert.equal(asJson.ok, false);
});

test('--help and --version print and exit 0', () => {
  for (const flag of ['--help', '-h']) {
    const help = cli([flag]);
    assert.equal(help.code, EXIT_OK);
    for (const text of ['Usage: jsonl-dataset-checker [options] <file...>', '--input-field', '--expected-field', '--group-field', '--no-groups', '--min-groups', '--max-size', '--any-extension', '--max-problems', '--json', 'Exit codes:', 'Default: document_id', 'Default: 50MB']) {
      assert.ok(help.stdout.includes(text), text);
    }
  }
  for (const flag of ['--version', '-v']) assert.deepEqual([cli([flag]).stdout, cli([flag]).code], [`${version}\n`, EXIT_OK]);
});

test('--json prints one document with the library result for each file', () => {
  const run = cli(['--json', 'examples/broken.jsonl', 'examples/chat.jsonl']);
  assert.equal(run.code, EXIT_PROBLEMS);
  const out = json(run.stdout);
  assert.deepEqual([out.version, out.ok, out.files.length], [version, false, 2]);
  const [broken, chat] = out.files;
  const bytes = readFileSync(join(root, 'examples/broken.jsonl'));
  const { accepted, ...rest } = checkFile('examples/broken.jsonl', bytes.length, () => bytes);
  assert.deepEqual(broken, { file: 'examples/broken.jsonl', ok: accepted, ...rest, accepted });
  assert.deepEqual([chat.file, chat.ok, chat.accepted, chat.rows, chat.format, chat.groups, chat.problemCount, chat.problems], ['examples/chat.jsonl', true, true, 4, 'chat', 3, 0, []]);
  assert.deepEqual(broken.problems[0], { row: 2, line: 2, message: 'Invalid JSON', fix: 'JSON needs double quotes around field names and text. Replace the single quotes.' });
  assert.deepEqual(broken.problems.at(-1)?.row, null);
  // JSON only: nothing else on standard output, and no colour codes.
  assert.ok(!run.stdout.includes(ESC));
  const ok = cli(['--json', 'examples/chat.jsonl']);
  assert.deepEqual([ok.code, json(ok.stdout).ok], [EXIT_OK, true]);
});

test('custom field names: --input-field, --expected-field and --group-field, in both spellings', (t) => {
  const dir = tempDir(t);
  const file = join(dir, 'tickets.jsonl');
  writeFileSync(file, jsonl(...['t1', 't2', 't3'].map((id) => ({ ticket: id, prompt: 'Question', completion: 'Answer' }))));
  const plain = cli([file]);
  assert.equal(plain.code, EXIT_PROBLEMS);
  assert.match(plain.stdout, /missing group key 'document_id'/);
  assert.match(plain.stdout, /This row has the fields: ticket, prompt, completion\./);
  assert.equal(cli([file, '--input-field', 'prompt', '--expected-field', 'completion', '--group-field', 'ticket']).code, EXIT_OK);
  assert.equal(cli(['--input-field=prompt', '--expected-field=completion', '--group-field=ticket', file]).code, EXIT_OK);
  const partly = cli([file, '--input-field', 'prompt', '--group-field', 'ticket', '--json']);
  assert.deepEqual(json(partly.stdout).files[0].problems.map((p) => p.message), Array(3).fill("missing or empty 'expected'"));
  const wrong = cli([file, '--input-field', 'prompt', '--expected-field', 'completion', '--group-field', 'id', '--json']);
  assert.equal(json(wrong.stdout).files[0].problems[0].message, "missing group key 'id'");
});

test('--no-groups skips the group rules and --min-groups changes the minimum', (t) => {
  const dir = tempDir(t);
  const file = join(dir, 'chat.jsonl');
  writeFileSync(file, jsonl({ messages: [{ role: 'user', content: 'Hi' }, { role: 'assistant', content: 'Hello' }] }));
  assert.equal(cli([file]).code, EXIT_PROBLEMS);
  const run = cli([file, '--no-groups']);
  assert.equal(run.code, EXIT_OK);
  assert.match(run.stdout, /1 row, 0 groups, format: chat messages, 0 problems/);
  const two = join(dir, 'two.jsonl');
  writeFileSync(two, jsonl(pair('a'), pair('b')));
  assert.equal(cli([two]).code, EXIT_PROBLEMS);
  assert.equal(cli([two, '--min-groups', '2']).code, EXIT_OK);
  assert.match(cli([two, '--min-groups', '4']).stdout, /Need at least 4 distinct group keys/);
});

test('--max-problems limits the problems listed, not the count, and says how many are left out', (t) => {
  const dir = tempDir(t);
  const file = join(dir, 'bad.jsonl');
  writeFileSync(file, Array.from({ length: 80 }, () => '{').join('\n'));
  const byDefault = cli([file]);
  assert.equal(byDefault.stdout.match(/Invalid JSON/g)?.length, 50);
  assert.match(byDefault.stdout, /80 rows, 0 groups, format: none detected, 81 problems/);
  assert.match(byDefault.stdout, /… and 31 more problems\. Raise --max-problems to list them\./);
  const three = json(cli([file, '--max-problems', '3', '--json']).stdout).files[0];
  assert.deepEqual([three.problems.length, three.problemCount, three.truncated], [3, 81, true]);
  const all = cli([file, '--max-problems=1000']);
  assert.equal(all.stdout.match(/Invalid JSON/g)?.length, 80);
  assert.doesNotMatch(all.stdout, /more problem/);
});

test('the file name must end in .jsonl unless --any-extension is given', (t) => {
  const dir = tempDir(t);
  const file = join(dir, 'train.ndjson');
  writeFileSync(file, valid);
  const run = cli([file, '--json']);
  assert.equal(run.code, EXIT_PROBLEMS);
  assert.deepEqual(json(run.stdout).files[0].problems.map((p) => [p.row, p.line, p.message]), [[null, null, CHECKER_MESSAGES.extension]]);
  assert.equal(json(run.stdout).files[0].rows, 3);
  assert.equal(cli([file, '--any-extension']).code, EXIT_OK);
});

test('a large file is read in pieces and gets the verdict of the library on the same bytes', (t) => {
  const dir = tempDir(t);
  const file = join(dir, 'large.jsonl');
  // About 40 MB: 400,000 rows of roughly 100 bytes, written in batches, with two bad rows in the middle.
  const handle = openSync(file, 'w');
  const rows = 400_000;
  for (let start = 0; start < rows; start += 20_000) {
    let batch = '';
    for (let index = start; index < start + 20_000; index += 1) {
      batch += index === 123_456 ? '{"document_id": "x", "input": "", "expected": "y"}\n'
        : index === 300_000 ? '{"document_id": "x", "input": "cut off\n'
          : `{"document_id": "doc-${index % 700}", "input": "Question number ${index} with some padding text", "expected": "Answer ${index}"}\n`;
    }
    writeSync(handle, batch);
  }
  closeSync(handle);
  const size = statSync(file).size;
  assert.ok(size > 35 * 1024 * 1024 && size < MAX_FILE_BYTES, `${size} bytes`);

  // A 40 MB heap limit: the file is 40 MB of text, which as one JavaScript string plus its lines would not fit.
  const run = runNode(['--max-old-space-size=40', bin, file, '--json']);
  assert.equal(run.code, EXIT_PROBLEMS, run.stderr);
  const [found] = json(run.stdout).files;
  assert.deepEqual([found.rows, found.groups, found.format, found.problemCount], [rows, 701, 'input-expected', 2]);
  assert.deepEqual(found.problems.map((p) => [p.row, p.line, p.message]), [[123_457, 123_457, "missing or empty 'input'"], [300_001, 300_001, 'Invalid JSON']]);

  const bytes = readFileSync(file);
  const { accepted, ...rest } = checkFile(file, bytes.length, () => bytes);
  assert.deepEqual(found, { file, ok: accepted, ...rest, accepted });
});

test('a file over the size limit is refused without being read, and --max-size moves the limit', (t) => {
  const dir = tempDir(t);
  const file = join(dir, 'huge.jsonl');
  // A sparse file: the size is set and nothing is written.
  writeFileSync(file, '');
  truncateSync(file, MAX_FILE_BYTES + 1);
  const started = performance.now();
  const run = cli([file, '--json']);
  assert.equal(run.code, EXIT_PROBLEMS);
  assert.deepEqual(json(run.stdout).files[0].problems.map((p) => p.message), [CHECKER_MESSAGES.tooLarge]);
  assert.equal(json(run.stdout).files[0].rows, 0);
  assert.ok(performance.now() - started < 5000);
  // Exactly 50 MB is allowed.
  const small = join(dir, 'small.jsonl');
  writeFileSync(small, valid);
  for (const [limit, code] of [['10', EXIT_PROBLEMS], ['10b', EXIT_PROBLEMS], [String(Buffer.byteLength(valid)), EXIT_OK], ['1KB', EXIT_OK], ['0.5mb', EXIT_OK], ['1GB', EXIT_OK]] as const) {
    assert.equal(cli([small, '--max-size', limit]).code, code, limit);
  }
  assert.match(cli([small, '--max-size', '10']).stdout, /Choose a non-empty JSONL dataset up to 10 bytes\./);
  assert.match(cli([small, '--max-size', '2MB', '--min-groups', '9']).stdout, /Need at least 9/);
});

test('an empty file and a file of blank lines are empty datasets', (t) => {
  const dir = tempDir(t);
  const empty = join(dir, 'empty.jsonl');
  writeFileSync(empty, '');
  const blank = join(dir, 'blank.jsonl');
  writeFileSync(blank, '\n\n  \n');
  for (const file of [empty, blank]) {
    const run = cli([file, '--json']);
    assert.equal(run.code, EXIT_PROBLEMS, file);
    assert.deepEqual(json(run.stdout).files[0].problems.map((p) => p.message), [CHECKER_MESSAGES.empty], file);
  }
});

test('a file that is not UTF-8 is reported as an encoding problem and its rows are not judged', (t) => {
  const dir = tempDir(t);
  const latin = join(dir, 'latin1.jsonl');
  writeFileSync(latin, Buffer.from('{"document_id": "a", "input": "caf\xe9", "expected": "x"}\n', 'latin1'));
  const utf16 = join(dir, 'utf16.jsonl');
  writeFileSync(utf16, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(valid, 'utf16le')]));
  // Invalid bytes far into the file, past the first piece read from disk.
  const late = join(dir, 'late.jsonl');
  writeFileSync(late, Buffer.concat([Buffer.from(`${Array.from({ length: 3000 }, (_, index) => JSON.stringify(pair(`g${index}`))).join('\n')}\n`), Buffer.from([0xc3, 0x28])]));
  assert.ok(statSync(late).size > 128 * 1024);
  for (const file of [latin, utf16, late]) {
    const run = cli([file, '--json']);
    assert.equal(run.code, EXIT_PROBLEMS, file);
    const [found] = json(run.stdout).files;
    assert.deepEqual([found.rows, found.format, found.groups, found.problems.map((p) => p.message)], [0, 'none', 0, [CHECKER_MESSAGES.encoding]], file);
  }
  const text = cli([latin]);
  assert.match(text.stdout, /latin1\.jsonl {2}file {2}Dataset must be UTF-8 encoded\n {6}Save the file again as UTF-8\./);
});

test('a byte order mark makes line 1 invalid, with a fix that names it', (t) => {
  const dir = tempDir(t);
  const file = join(dir, 'bom.jsonl');
  writeFileSync(file, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(jsonl(pair('z'), pair('a'), pair('b'), pair('c')))]));
  const run = cli([file, '--json']);
  assert.equal(run.code, EXIT_PROBLEMS);
  const [found] = json(run.stdout).files;
  assert.deepEqual(found.problems.map((p) => [p.row, p.line, p.message]), [[1, 1, CHECKER_MESSAGES.invalidJson]]);
  assert.match(found.problems[0].fix, /byte order mark/);
  assert.deepEqual([found.rows, found.groups], [4, 3]);
});

test('Windows line endings and a missing final newline are fine', (t) => {
  const dir = tempDir(t);
  const file = join(dir, 'crlf.jsonl');
  writeFileSync(file, valid.split('\n').join('\r\n'));
  assert.equal(cli([file]).code, EXIT_OK);
  writeFileSync(file, `${valid.split('\n').join('\r\n')}\r\n`);
  assert.match(cli([file]).stdout, /3 rows, 3 groups/);
});

test('- reads standard input, which has no file name to check', () => {
  const ok = cli(['-'], { input: valid });
  assert.equal(ok.code, EXIT_OK);
  assert.match(ok.stdout, /^PASS {2}<stdin>\n/);
  const bad = cli(['-', '--json'], { input: `${valid}\n{` });
  assert.equal(bad.code, EXIT_PROBLEMS);
  assert.deepEqual(json(bad.stdout).files[0].problems.map((p) => [p.line, p.message]), [[4, 'Invalid JSON']]);
  assert.equal(json(bad.stdout).files[0].file, '<stdin>');
  assert.match(cli(['-'], { input: '' }).stdout, /The dataset is empty\./);
  assert.match(cli(['-', '--max-size', '20'], { input: valid }).stdout, /up to 20 bytes/);
  assert.match(cli(['-'], { input: new Uint8Array([0x22, 0xe9, 0x22]) }).stdout, /Dataset must be UTF-8 encoded/);
});

test('a quoted glob is expanded by the tool, and -- ends the options', (t) => {
  const dir = tempDir(t);
  mkdirSync(join(dir, 'data', 'nested'), { recursive: true });
  writeFileSync(join(dir, 'data', 'a.jsonl'), valid);
  writeFileSync(join(dir, 'data', 'nested', 'b.jsonl'), valid);
  writeFileSync(join(dir, 'data', 'notes.txt'), 'not a dataset');
  writeFileSync(join(dir, '--json'), valid);
  const run = cli(['data/**/*.jsonl', '--json'], { cwd: dir });
  assert.deepEqual(json(run.stdout).files.map((file) => file.file), ['data/a.jsonl', 'data/nested/b.jsonl']);
  assert.equal(run.code, EXIT_OK);
  // A pattern that matches nothing is reported as a file that cannot be read.
  assert.equal(cli(['data/*.csv'], { cwd: dir }).code, EXIT_USAGE);
  // The same file given twice is checked once.
  assert.equal(json(cli(['data/a.jsonl', 'data/*.jsonl', '--json'], { cwd: dir }).stdout).files.length, 1);
  const dashed = cli(['--any-extension', '--', '--json'], { cwd: dir });
  assert.equal(dashed.code, EXIT_OK);
  assert.match(dashed.stdout, /^PASS {2}--json\n/);
});

test('colour is used only for a terminal, and NO_COLOR turns it off', () => {
  assert.equal(wantsColor({ isTTY: true }, {}), true);
  assert.equal(wantsColor({ isTTY: true }, { NO_COLOR: '' }), true);
  assert.equal(wantsColor({ isTTY: true }, { NO_COLOR: '1' }), false);
  assert.equal(wantsColor({ isTTY: true }, { NO_COLOR: '0' }), false);
  assert.equal(wantsColor({ isTTY: true }, { TERM: 'dumb' }), false);
  assert.equal(wantsColor({ isTTY: false }, {}), false);
  assert.equal(wantsColor({}, { FORCE_COLOR: '1' }), false);
  const report = { file: 'data.jsonl', result: checkJsonl('{') };
  const coloured = formatReport(report, true);
  const plain = formatReport(report, false);
  assert.ok(coloured.includes(`${ESC}[1;31mFAIL${ESC}[0m`));
  assert.ok(!plain.includes(ESC));
  // Colour changes nothing but the codes.
  assert.equal(coloured.replace(/\u001b\[[\d;]*m/g, ''), plain);
  assert.ok(formatReport({ file: 'data.jsonl', result: checkJsonl(valid) }, true).includes(`${ESC}[1;32mPASS${ESC}[0m`));
  // Through a pipe, as in these tests, there are no codes, whatever the environment says.
  for (const env of [{}, { NO_COLOR: '1' }, { FORCE_COLOR: '1', TERM: 'xterm-256color' }] as Record<string, string>[]) {
    assert.ok(!cli(['examples/broken.jsonl'], { env }).stdout.includes(ESC), JSON.stringify(env));
  }
});

test('control characters from the dataset or a file name are shown as text, never sent to the terminal', (t) => {
  assert.equal(printable(`a${ESC}[31mb\nc\r\u2028\u0085\u007f`), 'a\\x1b[31mb\\x0ac\\x0d\\u2028\\x85\\x7f');
  assert.equal(printable('café ✓ 日本語 …'), 'café ✓ 日本語 …');
  const dir = tempDir(t);
  const file = join(dir, 'tricky.jsonl');
  writeFileSync(file, `${JSON.stringify({ [`x${ESC}[2J\n::error::injected`]: 1 })}\n`);
  const run = cli([file]);
  assert.equal(run.code, EXIT_PROBLEMS);
  assert.ok(!run.stdout.includes(ESC));
  assert.doesNotMatch(run.stdout, /^::error/m);
  assert.ok(run.stdout.includes('x\\x1b[2J\\x0a::error::injected'));
});

test('arguments are parsed into fields and options', () => {
  assert.deepEqual(parseArgs(['a.jsonl', '--group-field', 'id', 'b.jsonl', '--no-groups', '--max-size=1.5KB', '--json']), {
    files: ['a.jsonl', 'b.jsonl'], fields: { group: 'id' }, options: { requireGroups: false, maxFileBytes: 1536 }, json: true, help: false, version: false,
  });
  assert.deepEqual(parseArgs(['--', '-x', '--json']).files, ['-x', '--json']);
  // A field name may contain = and may start with a dash when given after a space.
  assert.equal(parseArgs(['--input-field=a=b']).fields.input, 'a=b');
  assert.equal(parseArgs(['--input-field', '-in']).fields.input, '-in');
  assert.throws(() => parseArgs(['--nope']), UsageError);
});
