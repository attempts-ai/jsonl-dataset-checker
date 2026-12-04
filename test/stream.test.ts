import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { CHECKER_MESSAGES, MAX_FILE_BYTES, checkFile, checkJsonl, createFileCheck } from '../src/index.js';
import type { CheckOptions, CheckerFields } from '../src/index.js';
import { checkPath, checkStream } from '../src/node.js';
import { jsonl, pair, tempDir } from './helpers.js';

// Reading a file in pieces must give exactly the result of reading it whole. Every case below is cut into pieces of
// several sizes, including one byte at a time, which splits "\r\n" pairs and multi-byte characters across pieces.

const encode = (text: string) => new TextEncoder().encode(text);
const turn = [{ role: 'user', content: 'Hi' }, { role: 'assistant', content: 'Hello' }];
const valid = jsonl(pair('a'), pair('b'), pair('c'));

const cases: [string, Uint8Array][] = [
  ['valid', encode(valid)],
  ['valid with a final newline', encode(`${valid}\n`)],
  ['windows line endings', encode(`${valid.split('\n').join('\r\n')}\r\n`)],
  ['old mac line endings', encode(valid.split('\n').join('\r'))],
  ['a lone carriage return at the very end', encode(`${valid}\r`)],
  ['carriage return, blank, newline runs', encode(`${JSON.stringify(pair('a'))}\r\r\n\n\r${JSON.stringify(pair('b', { input: '' }))}\r\n\r\n${JSON.stringify(pair('c'))}`)],
  ['blank lines and spaces', encode(`\n${JSON.stringify(pair('a'))}\n   \n\t\n${JSON.stringify(pair('b'))}\n\n${JSON.stringify(pair('c', { expected: 5 }))}\n\n`)],
  ['only blank lines', encode('\n \n\t\r\n')],
  ['unicode line separator inside a string', encode(`${valid}\n{"document_id": "d", "input": "a\u2028b", "expected": "y"}`)],
  ['vertical tab, form feed and next-line breaks', encode(`${JSON.stringify(pair('a'))}\v${JSON.stringify(pair('b'))}\f${JSON.stringify(pair('c'))}\x85{`)],
  ['multi-byte text', encode(jsonl(pair('é'), pair('日本語', { input: '✓ café 🚀' }), pair('🚀', { expected: 'naïve' })))],
  ['byte order mark', encode(`\uFEFF${valid}`)],
  ['chat rows and a mix of problems', encode(jsonl({ document_id: 'a', messages: turn }, { messages: [{ role: 'bot' }], tools: 'x' }, '[1]', '{', pair('b'), '// comment'))],
  ['pretty-printed JSON', encode('{\n  "document_id": "a",\n  "input": "x",\n  "expected": "y"\n}')],
  ['more problems than are kept', encode(Array.from({ length: 120 }, () => '{').join('\n'))],
  ['latin-1 bytes', new Uint8Array([0x7b, 0x22, 0x61, 0x22, 0x3a, 0x22, 0xe9, 0x22, 0x7d])],
  ['invalid bytes after valid rows', new Uint8Array([...encode(`${valid}\n`), 0xff, 0xfe])],
  ['a multi-byte character cut off at the end', new Uint8Array([...encode(`${valid}\n"`), 0xe2, 0x9c])],
  ['utf-16 with a byte order mark', new Uint8Array([0xff, 0xfe, 0x7b, 0x00, 0x7d, 0x00])],
];

const settings: [string, Partial<CheckerFields> | undefined, CheckOptions][] = [
  ['defaults', undefined, {}],
  ['custom fields, no groups', { input: 'prompt', expected: 'completion', group: 'id' }, { requireGroups: false, maxProblems: 3 }],
  ['small limits', undefined, { maxFileBytes: 200, minGroups: 1, requireJsonlExtension: false }],
];

function pieces(bytes: Uint8Array, size: number): Uint8Array[] {
  const out: Uint8Array[] = [];
  for (let at = 0; at < bytes.length; at += size) out.push(bytes.subarray(at, at + size));
  return out;
}

test('a file read in pieces gets the result of the same file read whole', () => {
  let compared = 0;
  for (const [label, bytes] of cases) {
    for (const [setting, fields, options] of settings) {
      for (const name of ['data.jsonl', 'data.txt']) {
        const whole = checkFile(name, bytes.length, () => bytes, fields, options);
        for (const size of [1, 2, 3, 7, 64, 65536]) {
          const check = createFileCheck({ name, size: bytes.length }, fields, options);
          for (const piece of pieces(bytes, size)) check.push(piece);
          assert.deepEqual(check.end(), whole, `${label} / ${setting} / ${name} / pieces of ${size}`);
          compared += 1;
        }
      }
    }
  }
  assert.equal(compared, cases.length * settings.length * 2 * 6);
});

test('a file that is empty or over the limit asks for no bytes and ignores any it is given', () => {
  const empty = createFileCheck({ name: 'data.jsonl', size: 0 });
  assert.equal(empty.wantsBytes, false);
  assert.equal(empty.push(encode(valid)), false);
  assert.deepEqual(empty.end(), checkFile('data.jsonl', 0, () => { throw new Error('read'); }));
  const big = createFileCheck({ name: 'data.jsonl', size: MAX_FILE_BYTES + 1 });
  assert.equal(big.wantsBytes, false);
  assert.deepEqual(big.end(), checkFile('data.jsonl', MAX_FILE_BYTES + 1, () => { throw new Error('read'); }));
  assert.deepEqual(big.end().problems.map((p) => p.message), [CHECKER_MESSAGES.tooLarge]);
});

test('reading stops at the first invalid byte', () => {
  const check = createFileCheck({ name: 'data.jsonl', size: 100 });
  assert.equal(check.push(encode('{"a":')), true);
  assert.equal(check.push(new Uint8Array([0xff])), false);
  assert.equal(check.wantsBytes, false);
  assert.deepEqual(check.end().problems.map((p) => p.message), [CHECKER_MESSAGES.encoding]);
});

test('input of unknown size, such as a pipe, is counted as it arrives', async () => {
  const stream = (bytes: Uint8Array, size = 5) => Readable.from(pieces(bytes, size));
  const unknown = { name: null, size: null };
  // No name to check, so the result is the text check alone.
  assert.deepEqual(await checkStream(stream(encode(valid)), unknown), checkJsonl(valid));
  const bad = jsonl(pair('a'), '{', pair('b', { input: '' }));
  assert.deepEqual(await checkStream(stream(encode(bad)), unknown), checkJsonl(bad));
  // Nothing at all is an empty dataset; too much is refused once the limit is passed.
  assert.deepEqual((await checkStream(stream(new Uint8Array(0)), unknown)).problems.map((p) => p.message), [CHECKER_MESSAGES.empty]);
  const over = await checkStream(stream(encode(valid)), unknown, undefined, { maxFileBytes: 20 });
  assert.deepEqual([over.rows, over.accepted, over.problems.map((p) => p.message)], [0, false, ['Choose a non-empty JSONL dataset up to 20 bytes.']]);
  const exact = await checkStream(stream(encode(valid)), unknown, undefined, { maxFileBytes: encode(valid).length });
  assert.equal(exact.accepted, true);
  assert.deepEqual((await checkStream(stream(new Uint8Array([0x22, 0xe9, 0x22])), unknown)).problems.map((p) => p.message), [CHECKER_MESSAGES.encoding]);
});

test('checkPath reads a file from disk and gives the result of checkFile on its bytes', async (t) => {
  const dir = tempDir(t);
  for (const [label, bytes] of cases) {
    const path = join(dir, 'case.jsonl');
    writeFileSync(path, bytes);
    assert.deepEqual(await checkPath(path), checkFile(path, bytes.length, () => bytes), label);
  }
  const renamed = join(dir, 'case.json');
  writeFileSync(renamed, encode(valid));
  assert.deepEqual((await checkPath(renamed)).problems.map((p) => p.message), [CHECKER_MESSAGES.extension]);
  assert.equal((await checkPath(renamed, undefined, { requireJsonlExtension: false })).accepted, true);
  await assert.rejects(checkPath(join(dir, 'missing.jsonl')), { code: 'ENOENT' });
  await assert.rejects(checkPath(dir), { code: 'EISDIR' });
});

test('one very long line arriving in small pieces is not rescanned from its start each time', () => {
  // 4 MB on one line in 1 KB pieces: about 4,000 pieces. Rescanning the whole line for every piece would read 8 GB.
  const line = JSON.stringify(pair('a', { input: 'x'.repeat(4 * 1024 * 1024) }));
  const bytes = encode(`${line}\n${JSON.stringify(pair('b'))}\n${JSON.stringify(pair('c'))}`);
  const started = performance.now();
  const check = createFileCheck({ name: 'data.jsonl', size: bytes.length });
  for (const piece of pieces(bytes, 1024)) check.push(piece);
  const result = check.end();
  assert.deepEqual([result.accepted, result.rows, result.groups], [true, 3, 3]);
  assert.ok(performance.now() - started < 5000);
});
