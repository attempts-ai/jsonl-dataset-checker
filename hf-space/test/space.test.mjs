// Tests for the Hugging Face Space helpers and its copy of the checker. Run with: npm run test:space
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { hubFileUrl, settingsFor } from '../helpers.js';
import { checkJsonl } from '../checker.js';

test('hubFileUrl turns a blob URL into a resolve URL', () => {
  assert.equal(hubFileUrl('https://huggingface.co/datasets/a/b/blob/main/data/train.jsonl'), 'https://huggingface.co/datasets/a/b/resolve/main/data/train.jsonl');
});
test('hubFileUrl keeps a resolve URL and drops the query', () => {
  assert.equal(hubFileUrl(' https://huggingface.co/datasets/a/b/resolve/v1/x.jsonl?download=true '), 'https://huggingface.co/datasets/a/b/resolve/v1/x.jsonl');
});
test('hubFileUrl expands owner/dataset/path to the main branch', () => {
  assert.equal(hubFileUrl('a/b/sub/x.jsonl'), 'https://huggingface.co/datasets/a/b/resolve/main/sub/x.jsonl');
});
test('hubFileUrl refuses other hosts, model repos and bare repo names', () => {
  for (const bad of ['https://evil.example/datasets/a/b/resolve/main/x.jsonl', 'https://huggingface.co/a/b/resolve/main/x.jsonl', 'a/b', '', 'http://huggingface.co/datasets/a/b/resolve/main/x.jsonl']) {
    assert.throws(() => hubFileUrl(bad), /dataset file/, bad);
  }
});
test('settingsFor general skips groups and the extension rule', () => {
  const s = settingsFor('general', { input: 'prompt', expected: 'completion', group: 'document_id' });
  assert.equal(s.options.requireGroups, false);
  assert.equal(s.options.requireJsonlExtension, false);
  assert.deepEqual(s.fields, { input: 'prompt', expected: 'completion', group: 'document_id' });
});
test('settingsFor attempts keeps the Attempts defaults', () => {
  const s = settingsFor('attempts', { input: 'input', expected: 'expected', group: 'document_id' });
  assert.equal(s.options.requireGroups, true);
  assert.equal(s.options.requireJsonlExtension, true);
  assert.equal(s.options.maxFileBytes, 50 * 1024 * 1024);
});
test('settingsFor falls back to defaults for blank field names and an unknown preset', () => {
  const s = settingsFor('nope', { input: ' ', expected: '', group: '' });
  assert.deepEqual(s.fields, { input: 'input', expected: 'expected', group: 'document_id' });
  assert.equal(s.options.requireGroups, false);
});
test('general preset accepts a chat file with no group key; attempts preset refuses it', () => {
  const text = '{"messages":[{"role":"user","content":"hi"},{"role":"assistant","content":"hello"}]}\n';
  const g = settingsFor('general', {}); const a = settingsFor('attempts', {});
  assert.equal(checkJsonl(text, g.fields, g.options).accepted, true);
  assert.equal(checkJsonl(text, a.fields, a.options).accepted, false);
});
test('general preset reports a chat row that ends on the user', () => {
  const g = settingsFor('general', {});
  const r = checkJsonl('{"messages":[{"role":"user","content":"hi"}]}', g.fields, g.options);
  assert.equal(r.accepted, false);
  assert.match(r.problems[0].message, /assistant/);
});
test('the Space ships the current build of the checker', () => {
  assert.equal(readFileSync(new URL('../checker.js', import.meta.url), 'utf8'), readFileSync(new URL('../../dist/index.js', import.meta.url), 'utf8'));
});
