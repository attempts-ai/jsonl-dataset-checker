// Helpers for the Hugging Face Space page, kept apart from the DOM so they can be tested in Node.
const DEFAULT_FIELDS = { input: 'input', expected: 'expected', group: 'document_id' };
const MB = 1024 * 1024;

/** The rules for a preset: "attempts" is Attempts' upload rules; anything else is the general format check. */
export function settingsFor(preset, raw = {}) {
  const pick = (key) => (typeof raw[key] === 'string' && raw[key].trim() ? raw[key].trim() : DEFAULT_FIELDS[key]);
  const fields = { input: pick('input'), expected: pick('expected'), group: pick('group') };
  const options = preset === 'attempts'
    ? { requireGroups: true, requireJsonlExtension: true, maxFileBytes: 50 * MB, maxProblems: 200 }
    : { requireGroups: false, requireJsonlExtension: false, maxFileBytes: 500 * MB, maxProblems: 200 };
  return { fields, options };
}

/**
 * The download URL of a file in a public dataset repo on the Hub, from a blob or resolve URL or from
 * "owner/dataset/path/to/file". Throws for anything else, so the page only fetches from huggingface.co.
 */
export function hubFileUrl(input) {
  const text = String(input ?? '').trim();
  const refuse = () => { throw new Error('Give a dataset file: https://huggingface.co/datasets/owner/name/blob/main/file.jsonl or owner/name/file.jsonl'); };
  if (/^https?:\/\//i.test(text)) {
    let url;
    try { url = new URL(text); } catch { refuse(); }
    if (url.protocol !== 'https:' || url.hostname !== 'huggingface.co') refuse();
    const m = url.pathname.match(/^\/datasets\/([^/]+)\/([^/]+)\/(?:blob|resolve)\/([^/]+)\/(.+)$/);
    if (!m) refuse();
    return `https://huggingface.co/datasets/${m[1]}/${m[2]}/resolve/${m[3]}/${m[4]}`;
  }
  const parts = text.split('/').filter(Boolean);
  if (parts.length < 3 || parts.some((p) => p === '..')) refuse();
  const [owner, name, ...path] = parts;
  return `https://huggingface.co/datasets/${owner}/${name}/resolve/main/${path.join('/')}`;
}
