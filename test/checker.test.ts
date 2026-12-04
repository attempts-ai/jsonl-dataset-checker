// Ported from the tests of the browser checker at https://attempts.ai/tools/jsonl-dataset-checker/ . The bodies are
// unchanged, so the library gives the same verdicts as that page. Tests of this package's own options follow.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CHECKER_MESSAGES, DEFAULT_FIELDS, MAX_FILE_BYTES, MAX_PROBLEMS_SHOWN, checkFile, checkJsonl, decodeUtf8, fileProblems, problemLocation, resolveFields, summaryLines,
} from '../src/index.js';

const jsonl = (...rows: unknown[]) => rows.map((row) => (typeof row === 'string' ? row : JSON.stringify(row))).join('\n');
const pair = (id: unknown, over: Record<string, unknown> = {}) => ({ document_id: id, input: 'Question', expected: 'Answer', ...over });
const chat = (id: unknown, messages: unknown, over: Record<string, unknown> = {}) => ({ document_id: id, messages, ...over });
const turn = [{ role: 'user', content: 'Hi' }, { role: 'assistant', content: 'Hello' }];
const valid3 = [pair('a'), pair('b'), pair('c')];
const messages = (text: string, fields?: Parameters<typeof checkJsonl>[1]) => checkJsonl(text, fields).problems.map((problem) => problem.message);
/** The problems of one extra row appended to three valid ones (so the group rule is already met). */
const rowProblems = (row: unknown) => checkJsonl(jsonl(...valid3, row)).problems;

test('a valid input/expected file is accepted, with rows, format and groups counted', () => {
  const result = checkJsonl(jsonl(pair('a'), pair('a', { input: 'Second' }), pair('b'), pair('c')));
  assert.deepEqual({ rows: result.rows, format: result.format, groups: result.groups, accepted: result.accepted, problemCount: result.problemCount, truncated: result.truncated },
    { rows: 4, format: 'input-expected', groups: 3, accepted: true, problemCount: 0, truncated: false });
  assert.deepEqual(result.problems, []);
});

test('a valid chat file is accepted and detected as chat messages', () => {
  const result = checkJsonl(jsonl(chat('a', turn), chat('b', turn), chat('c', [{ role: 'system', content: 'Be brief.' }, ...turn])));
  assert.equal(result.accepted, true);
  assert.equal(result.format, 'chat');
  assert.equal(result.groups, 3);
});

test('each row is judged by its own format, so a file may mix both', () => {
  const result = checkJsonl(jsonl(pair('a'), chat('b', turn), pair('c')));
  assert.equal(result.accepted, true);
  assert.equal(result.format, 'mixed');
  // "messages": null is not a chat row (row.get("messages") is None), so the input and expected fields are required.
  assert.equal(checkJsonl(jsonl(pair('a', { messages: null }), pair('b'), pair('c'))).format, 'input-expected');
  assert.deepEqual(rowProblems({ document_id: 'd', messages: null }).map((p) => p.message), ["missing or empty 'input'", "missing or empty 'expected'"]);
});

test('blank lines are ignored and do not count as rows', () => {
  const result = checkJsonl(`\n${JSON.stringify(pair('a'))}\n   \n\t\n${JSON.stringify(pair('b'))}\r\n\r\n${JSON.stringify(pair('c'))}\n\n`);
  assert.equal(result.accepted, true);
  assert.equal(result.rows, 3);
});

test('row numbers count non-blank lines as the upload does, and the file line is kept too', () => {
  const result = checkJsonl(`${JSON.stringify(pair('a'))}\n\n\n${JSON.stringify(pair('b', { input: '' }))}\n${JSON.stringify(pair('c'))}\n${JSON.stringify(pair('d'))}`);
  assert.equal(result.problems.length, 1);
  assert.deepEqual({ row: result.problems[0].row, line: result.problems[0].line }, { row: 2, line: 4 });
  assert.equal(problemLocation(result.problems[0]), 'Row 2 (line 4)');
  assert.equal(problemLocation({ ...result.problems[0], line: 2 }), 'Row 2');
  assert.equal(problemLocation({ ...result.problems[0], row: null, line: null }), 'File');
});

test('nothing to check is reported as an empty dataset', () => {
  for (const text of ['', '\n\n', '   \n\t']) {
    const result = checkJsonl(text);
    assert.deepEqual(result.problems.map((p) => p.message), [CHECKER_MESSAGES.empty], JSON.stringify(text));
    assert.equal(result.accepted, false);
    assert.equal(result.format, 'none');
    assert.equal(result.problems[0].row, null);
  }
});

test('a line that is not valid JSON is reported with its line', () => {
  const result = checkJsonl(jsonl(...valid3, '{"document_id": "d", "input": "x", "expected": }'));
  assert.equal(result.accepted, false);
  assert.deepEqual(result.problems.map((p) => [p.row, p.line, p.message]), [[4, 4, CHECKER_MESSAGES.invalidJson]]);
  // Single quotes, trailing commas and comments are not JSON either.
  for (const line of ["{'document_id': 'd'}", '{"document_id": "d",}', '// comment', 'document_id,input,expected']) assert.deepEqual(rowProblems(line).map((p) => p.message), [CHECKER_MESSAGES.invalidJson], line);
});

test('pretty-printed JSON spread over several lines gets a hint to keep one object per line', () => {
  const result = checkJsonl('{\n  "document_id": "a",\n  "input": "x",\n  "expected": "y"\n}');
  assert.equal(result.accepted, false);
  assert.deepEqual(result.problems.map((p) => p.message), [...Array(5).fill(CHECKER_MESSAGES.invalidJson), CHECKER_MESSAGES.groups]);
  assert.match(result.problems[0].fix, /one line/);
});

test('a byte order mark at the start of the file makes the first line invalid, as on upload', () => {
  const result = checkJsonl(`\uFEFF${jsonl(pair('z'), ...valid3)}`);
  assert.equal(result.accepted, false);
  assert.deepEqual(result.problems.map((p) => [p.line, p.message]), [[1, CHECKER_MESSAGES.invalidJson]]);
  assert.match(result.problems[0].fix, /byte order mark/i);
});

test('a line that is valid JSON but not an object is refused', () => {
  for (const line of ['[1, 2]', '"text"', '42', 'true', 'null', `[${JSON.stringify(pair('d'))}]`]) {
    assert.deepEqual(rowProblems(line).map((p) => p.message), [CHECKER_MESSAGES.notObject], line);
  }
  assert.equal(CHECKER_MESSAGES.notObject, 'Each JSONL line must be an object');
  assert.match(rowProblems('[{"a": 1}]')[0].fix, /array/);
});

test('lines are split as Python splitlines does, including the Unicode line separator', () => {
  // A raw U+2028 inside a string is valid JSON, but the upload splits the line there.
  const result = checkJsonl(jsonl(...valid3, `{"document_id": "d", "input": "a\u2028b", "expected": "y"}`));
  assert.equal(result.accepted, false);
  assert.equal(result.rows, 5);
  // Old Mac line endings (\r alone) separate rows too.
  assert.equal(checkJsonl(valid3.map((row) => JSON.stringify(row)).join('\r')).rows, 3);
});

test('the group key is required on every row of either format', () => {
  for (const row of [{ input: 'x', expected: 'y' }, pair(null), pair(''), pair('   '), chat(undefined, turn), chat('', turn)]) {
    assert.deepEqual(rowProblems(row).map((p) => p.message), ["missing group key 'document_id'"], JSON.stringify(row));
  }
  // Any other value is turned into text: numbers, booleans, objects and lists are accepted.
  for (const id of [0, 7, false, true, {}, [], { a: 1 }]) assert.deepEqual(rowProblems(pair(id)), [], JSON.stringify(id));
});

test('group values are compared as text, so 1 and "1" are one group', () => {
  assert.equal(checkJsonl(jsonl(pair(1), pair('1'), pair(2), pair(3))).groups, 3);
  assert.equal(checkJsonl(jsonl(pair(1), pair('1'), pair(2))).accepted, false);
  // Not trimmed: "a" and " a" are different groups.
  assert.equal(checkJsonl(jsonl(pair('a'), pair(' a'), pair('a '))).groups, 3);
  // Python writes booleans as True and False.
  assert.equal(checkJsonl(jsonl(pair(true), pair('True'), pair(false), pair('False'), pair('x'))).groups, 3);
});

test('fewer than 3 distinct group values is refused with the upload message', () => {
  const result = checkJsonl(jsonl(pair('a'), pair('a'), pair('b'), pair('b')));
  assert.equal(result.accepted, false);
  assert.equal(result.groups, 2);
  assert.deepEqual(result.problems.map((p) => [p.row, p.message]), [[null, 'Need at least 3 distinct group keys to create train/val/test splits']]);
  assert.match(result.problems[0].fix, /found 2/i);
  assert.equal(checkJsonl(jsonl(pair('a'))).problems[0].message, CHECKER_MESSAGES.groups);
  assert.equal(checkJsonl(jsonl(pair('a'), pair('b'), pair('c'))).accepted, true);
});

test('input and expected must each be non-empty text, an object or a list', () => {
  const bad: [Record<string, unknown>, string[]][] = [
    [{ input: '' }, ["missing or empty 'input'"]],
    [{ input: '  \n' }, ["missing or empty 'input'"]],
    [{ input: null }, ["missing or empty 'input'"]],
    [{ input: 5 }, ["missing or empty 'input'"]],
    [{ input: true }, ["missing or empty 'input'"]],
    [{ expected: '' }, ["missing or empty 'expected'"]],
    [{ expected: 0 }, ["missing or empty 'expected'"]],
    [{ input: '', expected: null }, ["missing or empty 'input'", "missing or empty 'expected'"]],
  ];
  for (const [over, expected] of bad) assert.deepEqual(rowProblems(pair('d', over)).map((p) => p.message), expected, JSON.stringify(over));
  assert.deepEqual(rowProblems({ document_id: 'd' }).map((p) => p.message), ["missing or empty 'input'", "missing or empty 'expected'"]);
  // Objects and lists are kept as JSON, so even an empty one is not empty text.
  for (const value of [{ total: 1 }, ['a'], {}, []]) assert.deepEqual(rowProblems(pair('d', { input: value, expected: value })), [], JSON.stringify(value));
  // A number is refused; the fix says which kinds of value are accepted.
  assert.match(rowProblems(pair('d', { expected: 5 }))[0].fix, /text, a JSON object or a list/);
});

test('a row with other field names lists the fields it does have', () => {
  const [problem] = rowProblems({ document_id: 'd', prompt: 'x', completion: 'y' });
  assert.match(problem.fix, /document_id, prompt, completion/);
});

test('the field names can be changed, as under Dataset preparation in the console', () => {
  const rows = ['t1', 't2', 't3'].map((id) => ({ ticket: id, prompt: 'Question', completion: 'Answer' }));
  const fields = { input: 'prompt', expected: 'completion', group: 'ticket' };
  assert.equal(checkJsonl(jsonl(...rows), fields).accepted, true);
  assert.deepEqual(messages(jsonl(...rows)).slice(0, 1), ["missing group key 'document_id'"]);
  assert.deepEqual(messages(jsonl(...rows, { ticket: 't4', prompt: '' }), fields), ["missing or empty 'prompt'", "missing or empty 'completion'"]);
  assert.deepEqual(messages(jsonl(...rows, { prompt: 'x', completion: 'y' }), fields), ["missing group key 'ticket'"]);
  // The chat field is always "messages"; only the group key applies to chat rows.
  assert.equal(checkJsonl(jsonl(...['a', 'b', 'c'].map((id) => ({ ticket: id, messages: turn }))), fields).accepted, true);
});

test('field names are trimmed and fall back to the documented defaults', () => {
  assert.deepEqual(DEFAULT_FIELDS, { input: 'input', expected: 'expected', group: 'document_id' });
  assert.deepEqual(resolveFields({}), DEFAULT_FIELDS);
  assert.deepEqual(resolveFields({ input: '  ', expected: '', group: undefined }), DEFAULT_FIELDS);
  assert.deepEqual(resolveFields({ input: ' prompt ', expected: 'completion', group: 'id' }), { input: 'prompt', expected: 'completion', group: 'id' });
});

test('field names that are also object built-ins are read from the row only', () => {
  const fields = { input: 'constructor', expected: 'toString', group: '__proto__' };
  assert.deepEqual(messages(jsonl({ a: 1 }), fields).slice(0, 1), ["missing group key '__proto__'"]);
  const rows = ['a', 'b', 'c'].map((id) => `{"__proto__": "${id}", "constructor": "x", "toString": "y"}`);
  assert.equal(checkJsonl(rows.join('\n'), fields).accepted, true);
});

test('messages must be a non-empty list', () => {
  for (const value of [[], 'text', {}, 5, true]) {
    assert.deepEqual(rowProblems(chat('d', value)).map((p) => p.message), ["'messages' must be a non-empty list"], JSON.stringify(value));
  }
});

test('the last message must be from the assistant', () => {
  for (const list of [[{ role: 'user', content: 'Hi' }], [...turn, { role: 'user', content: 'More' }], [...turn, { role: 'tool', content: '{}' }], [...turn, 'text'], [{ content: 'no role' }]]) {
    assert.equal(rowProblems(chat('d', list))[0].message, "'messages' must end with an assistant message", JSON.stringify(list));
  }
});

test('every message must be an object with one of the four roles', () => {
  for (const first of [{ role: 'developer', content: 'x' }, { role: 'Assistant', content: 'x' }, { role: 'function', content: 'x' }, { content: 'x' }, 'text', null, 5]) {
    assert.deepEqual(rowProblems(chat('d', [first, ...turn])).map((p) => p.message), ['invalid message role'], JSON.stringify(first));
  }
  const all = [{ role: 'system', content: 's' }, { role: 'user', content: 'u' }, { role: 'assistant', content: 'a' }, { role: 'tool', content: 't' }, { role: 'assistant', content: 'done' }];
  assert.deepEqual(rowProblems(chat('d', all)), []);
  // Messages before the last one are not checked for content.
  assert.deepEqual(rowProblems(chat('d', [{ role: 'user' }, { role: 'assistant', content: 'ok' }])), []);
});

test('an optional tools list must be a list of objects', () => {
  for (const tools of ['x', {}, null, 5, ['name'], [{}, 1]]) {
    assert.deepEqual(rowProblems(chat('d', turn, { tools })).map((p) => p.message), ['tools must be a list of objects'], JSON.stringify(tools));
  }
  for (const tools of [[], [{ type: 'function', function: { name: 'lookup' } }]]) assert.deepEqual(rowProblems(chat('d', turn, { tools })), [], JSON.stringify(tools));
  // tools is only looked at on chat rows.
  assert.deepEqual(rowProblems(pair('d', { tools: 'x' })), []);
});

test('the final assistant message needs content or tool calls', () => {
  const last = (message: Record<string, unknown>) => rowProblems(chat('d', [{ role: 'user', content: 'Hi' }, { role: 'assistant', ...message }])).map((p) => p.message);
  const missing = ["missing or empty 'assistant content or tool_calls'"];
  for (const message of [{}, { content: '' }, { content: null }, { content: '', tool_calls: null }, { content: '   ' }, { content: 5 }, { content: true }, { content: '', tool_calls: 0 }]) {
    assert.deepEqual(last(message), missing, JSON.stringify(message));
  }
  const calls = [{ id: 'call_1', type: 'function', function: { name: 'lookup', arguments: '{}' } }];
  for (const message of [{ content: 'Done.' }, { tool_calls: calls }, { content: '', tool_calls: calls }, { content: null, tool_calls: calls }, { content: [{ type: 'text', text: 'Done.' }] }, { content: { text: 'x' } }]) {
    assert.deepEqual(last(message), [], JSON.stringify(message));
  }
  // Mirrors `content or tool_calls`: whitespace-only content is used as it is and is empty, even with tool calls,
  // while an empty tool_calls list is still a list and passes.
  assert.deepEqual(last({ content: '  ', tool_calls: calls }), missing);
  assert.deepEqual(last({ content: '', tool_calls: [] }), []);
});

test('several problems on one row are all listed, in the upload order', () => {
  const row = { messages: [{ role: 'narrator', content: 'x' }, { role: 'assistant', content: '' }], tools: 'x' };
  assert.deepEqual(rowProblems(row).map((p) => p.message), ["missing group key 'document_id'", 'invalid message role', 'tools must be a list of objects', "missing or empty 'assistant content or tool_calls'"]);
  assert.ok(rowProblems(row).every((p) => p.row === 4 && p.fix.length > 20));
});

test('only the first problems are kept for display, and the total is still counted', () => {
  const bad = Array.from({ length: 5000 }, (_, index) => JSON.stringify({ document_id: `g${index}`, input: '' }));
  const result = checkJsonl(bad.join('\n'));
  assert.equal(MAX_PROBLEMS_SHOWN, 50);
  assert.equal(result.problems.length, 50);
  assert.equal(result.problemCount, 10000);
  assert.equal(result.truncated, true);
  assert.equal(result.rows, 5000);
  assert.equal(result.accepted, false);
  assert.equal(checkJsonl(bad.slice(0, 3).join('\n'), undefined, { maxProblems: 2 }).problems.length, 2);
});

test('a large valid paste is checked in well under a second per 100,000 rows', () => {
  const rows = Array.from({ length: 100_000 }, (_, index) => `{"document_id": "doc-${index % 500}", "input": "Question ${index}", "expected": "Answer ${index}"}`);
  const started = performance.now();
  const result = checkJsonl(rows.join('\n'));
  assert.equal(result.accepted, true);
  assert.deepEqual([result.rows, result.groups], [100_000, 500]);
  assert.ok(performance.now() - started < 3000);
});

test('the summary says what was found and whether it would be accepted', () => {
  const ok = summaryLines(checkJsonl(jsonl(...valid3)));
  assert.deepEqual(ok, { verdict: 'Passes every check', rows: '3', format: 'Input and expected output', groups: '3', problems: '0' });
  const bad = summaryLines(checkJsonl(jsonl(chat('a', turn), chat('a', []))));
  assert.deepEqual(bad, { verdict: 'Would be refused', rows: '2', format: 'Chat messages', groups: '1', problems: '2' });
  assert.equal(summaryLines(checkJsonl(jsonl(pair('a'), chat('b', turn), pair('c')))).format, 'Both formats in one file');
  assert.equal(summaryLines(checkJsonl('')).format, 'None detected');
  assert.equal(summaryLines(checkJsonl(Array.from({ length: 1200 }, (_, i) => JSON.stringify(pair(`g${i}`))).join('\n'))).rows, '1,200');
});

test('a chosen file must be named .jsonl, non-empty and at most 50 MB', () => {
  assert.equal(MAX_FILE_BYTES, 50 * 1024 * 1024);
  assert.deepEqual(fileProblems('data.jsonl', 10), []);
  assert.deepEqual(fileProblems('DATA.JSONL', MAX_FILE_BYTES), []);
  for (const name of ['data.json', 'data.txt', 'data.csv', 'README', '.jsonl', 'data.jsonl.gz']) {
    assert.deepEqual(fileProblems(name, 10).map((p) => p.message), [CHECKER_MESSAGES.extension], name);
  }
  assert.equal(CHECKER_MESSAGES.extension, 'Use a JSONL dataset.');
  assert.deepEqual(fileProblems('data.jsonl', 0).map((p) => p.message), [CHECKER_MESSAGES.empty]);
  assert.deepEqual(fileProblems('data.jsonl', MAX_FILE_BYTES + 1).map((p) => p.message), [CHECKER_MESSAGES.tooLarge]);
  assert.deepEqual(fileProblems('data.json', MAX_FILE_BYTES + 1).map((p) => p.message), [CHECKER_MESSAGES.extension, CHECKER_MESSAGES.tooLarge]);
  assert.match(CHECKER_MESSAGES.tooLarge, /50 MB/);
  assert.ok(fileProblems('data.json', 10).every((p) => p.row === null && p.fix.length > 20));
});

test('file bytes must be UTF-8, and a byte order mark is kept for the line check', () => {
  const bytes = (text: string) => new TextEncoder().encode(text);
  assert.equal(decodeUtf8(bytes('{"input": "café ✓"}')), '{"input": "café ✓"}');
  assert.equal(decodeUtf8(new Uint8Array([0x7b, 0xff, 0xfe, 0x7d])), null);
  // Latin-1 "é" is not valid UTF-8.
  assert.equal(decodeUtf8(new Uint8Array([0x22, 0xe9, 0x22])), null);
  // UTF-16 with a byte order mark is not UTF-8 either.
  assert.equal(decodeUtf8(new Uint8Array([0xff, 0xfe, 0x7b, 0x00])), null);
  assert.equal(decodeUtf8(new Uint8Array([0xef, 0xbb, 0xbf, 0x7b, 0x7d]))!.charCodeAt(0), 0xfeff);
  assert.equal(CHECKER_MESSAGES.encoding, 'Dataset must be UTF-8 encoded');
});

test('a file is checked by name, size and encoding first, then by its rows', () => {
  const bytes = (text: string) => new TextEncoder().encode(text);
  const good = bytes(jsonl(...valid3));
  assert.equal(checkFile('data.jsonl', good.length, () => good).accepted, true);
  // A wrong extension is reported and the rows are still checked.
  const renamed = checkFile('data.json', good.length, () => good);
  assert.deepEqual([renamed.accepted, renamed.rows, renamed.problemCount], [false, 3, 1]);
  assert.equal(renamed.problems[0].message, CHECKER_MESSAGES.extension);
  // File problems come before row problems.
  const bad = bytes(jsonl(pair('a'), pair('b', { input: '' })));
  assert.deepEqual(checkFile('data.txt', bad.length, () => bad).problems.map((p) => p.message), [CHECKER_MESSAGES.extension, "missing or empty 'input'", CHECKER_MESSAGES.groups]);
  // Not UTF-8: nothing else can be checked.
  const latin = new Uint8Array([0x7b, 0x22, 0x61, 0x22, 0x3a, 0x22, 0xe9, 0x22, 0x7d]);
  const encoded = checkFile('data.jsonl', latin.length, () => latin);
  assert.deepEqual([encoded.accepted, encoded.rows, encoded.format], [false, 0, 'none']);
  assert.deepEqual(encoded.problems.map((p) => p.message), [CHECKER_MESSAGES.encoding]);
  // Empty and oversized files are never read.
  const unread = () => { throw new Error('read'); };
  assert.deepEqual(checkFile('data.jsonl', 0, unread).problems.map((p) => p.message), [CHECKER_MESSAGES.empty]);
  const big = checkFile('data.jsonl', MAX_FILE_BYTES + 1, unread);
  assert.deepEqual([big.accepted, big.problems.map((p) => p.message)], [false, [CHECKER_MESSAGES.tooLarge]]);
  // The display cap still holds with file problems in front.
  const many = bytes(Array.from({ length: 200 }, () => '{').join('\n'));
  const capped = checkFile('data.txt', many.length, () => many);
  assert.deepEqual([capped.problems.length, capped.problemCount, capped.truncated], [50, 202, true]);
  assert.equal(capped.problems[0].message, CHECKER_MESSAGES.extension);
});

// ---- Options this package adds. With none given, everything above holds. ----

test('requireGroups: false drops the group key and the minimum number of groups, and nothing else', () => {
  const rows = jsonl({ input: 'Question', expected: 'Answer' }, { messages: turn });
  assert.deepEqual(messages(rows), ["missing group key 'document_id'", "missing group key 'document_id'", CHECKER_MESSAGES.groups]);
  const result = checkJsonl(rows, undefined, { requireGroups: false });
  assert.deepEqual([result.accepted, result.rows, result.groups, result.format], [true, 2, 0, 'mixed']);
  // Group values that are present are still counted, and the other rules still apply.
  assert.equal(checkJsonl(jsonl(pair('a'), pair('b')), undefined, { requireGroups: false }).groups, 2);
  assert.deepEqual(checkJsonl(jsonl({ input: '' }, { messages: [] }), undefined, { requireGroups: false }).problems.map((p) => p.message),
    ["missing or empty 'input'", "missing or empty 'expected'", "'messages' must be a non-empty list"]);
  // An empty file is still empty.
  assert.deepEqual(checkJsonl('', undefined, { requireGroups: false }).problems.map((p) => p.message), [CHECKER_MESSAGES.empty]);
});

test('minGroups changes how many distinct groups are needed, and the message says the number', () => {
  const two = jsonl(pair('a'), pair('b'));
  assert.equal(checkJsonl(two, undefined, { minGroups: 2 }).accepted, true);
  assert.equal(checkJsonl(two, undefined, { minGroups: 0 }).accepted, true);
  assert.equal(checkJsonl(jsonl(pair('a')), undefined, { minGroups: 1 }).accepted, true);
  assert.deepEqual(checkJsonl(jsonl(...valid3), undefined, { minGroups: 5 }).problems.map((p) => [p.row, p.message]), [[null, 'Need at least 5 distinct group keys']]);
  // The default wording is the upload's.
  assert.equal(checkJsonl(two, undefined, { minGroups: 3 }).problems[0].message, CHECKER_MESSAGES.groups);
  // The group key is still required on every row.
  assert.deepEqual(checkJsonl(jsonl({ input: 'x', expected: 'y' }), undefined, { minGroups: 0 }).problems.map((p) => p.message), ["missing group key 'document_id'"]);
});

test('maxFileBytes changes the size limit, and the message names the limit in use', () => {
  const bytes = new TextEncoder().encode(jsonl(...valid3));
  assert.equal(checkFile('data.jsonl', bytes.length, () => bytes, undefined, { maxFileBytes: bytes.length }).accepted, true);
  const small = checkFile('data.jsonl', bytes.length, () => { throw new Error('read'); }, undefined, { maxFileBytes: bytes.length - 1 });
  assert.equal(small.accepted, false);
  assert.match(small.problems[0].message, /^Choose a non-empty JSONL dataset up to [\d,]+ bytes\.$/);
  assert.deepEqual(fileProblems('data.jsonl', 3 * 1024 * 1024, { maxFileBytes: 2 * 1024 * 1024 }).map((p) => p.message), ['Choose a non-empty JSONL dataset up to 2 MB.']);
  // A higher limit lets a file over 50 MB through the size check.
  assert.deepEqual(fileProblems('data.jsonl', MAX_FILE_BYTES + 1, { maxFileBytes: MAX_FILE_BYTES * 2 }), []);
  assert.deepEqual(fileProblems('data.jsonl', MAX_FILE_BYTES + 1, { maxFileBytes: MAX_FILE_BYTES }).map((p) => p.message), [CHECKER_MESSAGES.tooLarge]);
});

test('requireJsonlExtension: false accepts any file name', () => {
  for (const name of ['train.json', 'train.ndjson', 'train', 'train.txt']) {
    assert.deepEqual(fileProblems(name, 10, { requireJsonlExtension: false }), [], name);
    assert.deepEqual(fileProblems(name, 10).map((p) => p.message), [CHECKER_MESSAGES.extension], name);
  }
  const bytes = new TextEncoder().encode(jsonl(...valid3));
  assert.equal(checkFile('train.ndjson', bytes.length, () => bytes, undefined, { requireJsonlExtension: false }).accepted, true);
});

test('maxProblems applies to files too, and 0 keeps none while still counting', () => {
  const bytes = new TextEncoder().encode(Array.from({ length: 10 }, () => '{').join('\n'));
  const two = checkFile('data.txt', bytes.length, () => bytes, undefined, { maxProblems: 2 });
  assert.deepEqual([two.problems.length, two.problemCount, two.truncated], [2, 12, true]);
  assert.equal(two.problems[0].message, CHECKER_MESSAGES.extension);
  const none = checkJsonl('{', undefined, { maxProblems: 0 });
  assert.deepEqual([none.problems.length, none.problemCount, none.truncated, none.accepted], [0, 2, true, false]);
});

test('an option that is not a whole number, 0 or more, is refused instead of being guessed at', () => {
  for (const bad of [{ maxProblems: -1 }, { minGroups: 1.5 }, { maxFileBytes: Number.NaN }, { maxProblems: Infinity }]) {
    assert.throws(() => checkJsonl('{}', undefined, bad), RangeError, JSON.stringify(bad));
  }
});

test('strict JSON: NaN and Infinity are not JSON, and duplicate keys keep the last value', () => {
  assert.deepEqual(rowProblems('{"document_id": "d", "input": NaN, "expected": "y"}').map((p) => p.message), [CHECKER_MESSAGES.invalidJson]);
  assert.deepEqual(rowProblems('{"document_id": "d", "input": "x", "expected": Infinity}').map((p) => p.message), [CHECKER_MESSAGES.invalidJson]);
  assert.deepEqual(rowProblems('{"document_id": "d", "input": "", "input": "x", "expected": "y"}'), []);
});
