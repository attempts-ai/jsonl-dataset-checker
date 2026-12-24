// The Space page: reads a file, pasted rows or a Hub file, runs the checker locally and shows the result.
import { checkFile, checkJsonl, problemLocation, summaryLines } from './checker.js';
import { hubFileUrl, settingsFor } from './helpers.js';

const $ = (id) => document.getElementById(id);
const BROKEN = [
  '{"messages": [{"role": "user", "content": "Where is my order?"}, {"role": "assistant", "content": "It ships today."}]}',
  '{"messages": [{"role": "user", "content": "Can I return it?"}]}',
  "{'messages': [{'role': 'user', 'content': 'single quotes'}]}",
  '{"messages": [{"role": "customer", "content": "Hi"}, {"role": "assistant", "content": "Hello!"}]}',
  '{"prompt": "Translate: cat", "completion": ""},',
].join('\n');

function current() {
  return settingsFor($('preset').value, { input: $('fin').value, expected: $('fexp').value, group: $('fgrp').value });
}

function show(result) {
  const s = summaryLines(result);
  $('out').classList.remove('hidden');
  $('verdict').textContent = result.accepted ? '✓ ' + s.verdict : '✗ ' + s.verdict;
  $('verdict').className = 'verdict ' + (result.accepted ? 'ok' : 'bad');
  $('sRows').textContent = s.rows; $('sFormat').textContent = s.format; $('sGroups').textContent = s.groups; $('sProblems').textContent = s.problems;
  const body = $('tbl').querySelector('tbody');
  body.replaceChildren();
  for (const p of result.problems) {
    const tr = document.createElement('tr');
    for (const [text, cls] of [[problemLocation(p), 'loc'], [p.message, ''], [p.fix, 'fix']]) {
      const td = document.createElement('td'); td.textContent = text; if (cls) td.className = cls; tr.append(td);
    }
    body.append(tr);
  }
  $('tbl').classList.toggle('hidden', result.problems.length === 0);
  $('more').textContent = result.truncated ? `Showing the first ${result.problems.length} of ${result.problemCount} problems.` : '';
  $('cta').classList.toggle('hidden', !result.accepted);
}

function fail(message) {
  $('out').classList.remove('hidden');
  $('verdict').textContent = message; $('verdict').className = 'verdict bad err';
  for (const id of ['sRows', 'sFormat', 'sGroups', 'sProblems']) $(id).textContent = '–';
  $('tbl').classList.add('hidden'); $('more').textContent = ''; $('cta').classList.add('hidden');
}

async function checkUpload(file) {
  const { fields, options } = current();
  const bytes = file.size <= options.maxFileBytes ? new Uint8Array(await file.arrayBuffer()) : new Uint8Array();
  show(checkFile(file.name, file.size, () => bytes, fields, options));
}

function checkText(text) {
  const { fields, options } = current();
  show(checkJsonl(text, fields, options));
}

async function checkHub() {
  let url;
  try { url = hubFileUrl($('hub').value); } catch (e) { return fail(e.message); }
  $('verdict').textContent = 'Downloading…';
  try {
    const res = await fetch(url);
    if (!res.ok) return fail(res.status === 401 || res.status === 403 || res.status === 404 ? `Could not download it (${res.status}). Is the dataset public and the path right?` : `The Hub answered ${res.status}.`);
    const name = url.split('/').pop();
    const buf = new Uint8Array(await res.arrayBuffer());
    const { fields, options } = current();
    show(checkFile(name, buf.byteLength, () => buf, fields, options));
  } catch {
    fail('Could not reach the Hub. Check your connection and try again.');
  }
}

for (const tab of document.querySelectorAll('[data-tab]')) {
  tab.addEventListener('click', () => {
    for (const t of document.querySelectorAll('[data-tab]')) t.setAttribute('aria-selected', String(t === tab));
    for (const p of document.querySelectorAll('[data-panel]')) p.classList.toggle('hidden', p.dataset.panel !== tab.dataset.tab);
  });
}
const drop = $('drop'), input = $('file');
drop.addEventListener('click', () => input.click());
drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
input.addEventListener('change', () => input.files[0] && checkUpload(input.files[0]));
drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); const f = e.dataTransfer.files[0]; if (f) checkUpload(f); });
$('checkPaste').addEventListener('click', () => checkText($('paste').value));
$('loadBroken').addEventListener('click', () => { $('paste').value = BROKEN; checkText(BROKEN); });
$('checkHub').addEventListener('click', checkHub);
$('hub').addEventListener('keydown', (e) => { if (e.key === 'Enter') checkHub(); });
$('preset').addEventListener('change', () => {
  if ($('preset').value === 'attempts') { $('fin').value = 'input'; $('fexp').value = 'expected'; $('fgrp').value = 'document_id'; }
});
