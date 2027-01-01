// The checks, with no imports and no I/O: text or bytes in, a result out. This file runs unchanged in Node and in a
// browser. The defaults are the rules Attempts (https://attempts.ai/) applies when a dataset is uploaded; every
// Attempts-specific limit is an option.

export type CheckerFields = { input: string; expected: string; group: string };
/** The field names Attempts starts with. */
export const DEFAULT_FIELDS: CheckerFields = { input: 'input', expected: 'expected', group: 'document_id' };
/** Attempts' upload limit: 50 MB. */
export const MAX_FILE_BYTES = 50 * 1024 * 1024;
/** Problems kept in the result by default; the total is still counted. */
export const MAX_PROBLEMS_SHOWN = 50;
/** Attempts splits a dataset by group into training, validation and test, so it needs 3 groups. */
export const MIN_GROUPS = 3;
export const ROLES = ['system', 'user', 'assistant', 'tool'] as const;

/** Messages that have no field name or limit in them, as Attempts words them on upload. */
export const CHECKER_MESSAGES = {
  extension: 'Use a JSONL dataset.',
  tooLarge: 'Choose a non-empty JSONL dataset up to 50 MB.',
  encoding: 'Dataset must be UTF-8 encoded',
  empty: 'The dataset is empty.',
  invalidJson: 'Invalid JSON',
  notObject: 'Each JSONL line must be an object',
  messagesList: "'messages' must be a non-empty list",
  lastAssistant: "'messages' must end with an assistant message",
  role: 'invalid message role',
  tools: 'tools must be a list of objects',
  groups: 'Need at least 3 distinct group keys to create train/val/test splits',
} as const;

export type Problem = {
  /** The position among non-blank lines, starting at 1. Null for a problem with the whole file. */
  row: number | null;
  /** The line in the text or file, starting at 1. Null for a problem with the whole file. */
  line: number | null;
  message: string;
  fix: string;
};
/** Rows that pass every rule but would teach the wrong thing. A warning never changes `accepted`. */
export type Warning = {
  code: 'json-not-text';
  /** How many rows it applies to. */
  rows: number;
  /** The lines of the first of them, up to MAX_WARNING_LINES. */
  lines: number[];
  message: string;
  fix: string;
};
/** Lines kept for a warning; its rows are all counted. */
export const MAX_WARNING_LINES = 5;
export type DetectedFormat = 'input-expected' | 'chat' | 'mixed' | 'none';
export type CheckResult = {
  rows: number;
  format: DetectedFormat;
  /** Distinct group values among the rows that have one. */
  groups: number;
  problems: Problem[];
  problemCount: number;
  truncated: boolean;
  accepted: boolean;
  warnings: Warning[];
};

export type CheckOptions = {
  /** Problems kept in `problems`; `problemCount` still counts all of them. Default 50. */
  maxProblems?: number;
  /** False skips both group rules: the group key on every row and the minimum number of groups. Default true. */
  requireGroups?: boolean;
  /** Distinct group values the file needs. Default 3. */
  minGroups?: number;
  /** Largest file accepted, in bytes. Default 50 MB. Used by the file checks only. */
  maxFileBytes?: number;
  /** False accepts any file name. Default true: the name must end in .jsonl. Used by the file checks only. */
  requireJsonlExtension?: boolean;
};
type Settings = Required<CheckOptions>;

function wholeNumber(name: string, value: number | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(`${name} must be a whole number, 0 or more`);
  return value;
}

function settings(options: CheckOptions = {}): Settings {
  return {
    maxProblems: wholeNumber('maxProblems', options.maxProblems, MAX_PROBLEMS_SHOWN),
    requireGroups: options.requireGroups ?? true,
    minGroups: wholeNumber('minGroups', options.minGroups, MIN_GROUPS),
    maxFileBytes: wholeNumber('maxFileBytes', options.maxFileBytes, MAX_FILE_BYTES),
    requireJsonlExtension: options.requireJsonlExtension ?? true,
  };
}

// What Python's str.strip() removes and str.splitlines() splits on, because that is what the upload uses. Both differ
// from JavaScript's trim() and from a plain split on "\n": a byte order mark is not whitespace there, and U+2028
// inside a string ends the line.
const PY_SPACE = '\\t\\n\\v\\f\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000';
const BLANK = new RegExp(`^[${PY_SPACE}]*$`);
const LINE_BREAK = /\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/;

const own = (row: Record<string, unknown>, key: string): unknown => (Object.prototype.hasOwnProperty.call(row, key) ? row[key] : undefined);
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const quoted = (name: string) => `'${name}'`;

/** Python truthiness, for `content or tool_calls`: empty text, lists and objects, zero, false and null are falsy. */
function truthy(value: unknown): boolean {
  if (value === null || value === undefined || value === false || value === 0 || value === '') return false;
  if (Array.isArray(value)) return value.length > 0;
  if (isObject(value)) return Object.keys(value).length > 0;
  return true;
}

/** Text that is not blank, or any object or list (accepted, so never empty; holdsBareJson covers what a trainer may make of it). */
function hasText(value: unknown): boolean {
  if (typeof value === 'string') return !BLANK.test(value);
  return typeof value === 'object' && value !== null;
}

/** Groups are compared as text, so 1 and "1" are the same group. */
function groupText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'boolean') return value ? 'True' : 'False';
  if (typeof value === 'number') return String(value);
  return `\u0000${JSON.stringify(value)}`;
}

function fieldList(row: Record<string, unknown>): string {
  const keys = Object.keys(row);
  if (keys.length === 0) return 'This row has no fields.';
  const shown = keys.slice(0, 8).map((key) => (key.length > 40 ? `${key.slice(0, 40)}…` : key)).join(', ');
  return `This row has the fields: ${shown}${keys.length > 8 ? ', …' : ''}.`;
}

function invalidJsonFix(line: string, first: boolean): string {
  const text = line.trim();
  if (first && line.charCodeAt(0) === 0xfeff) return 'The file starts with a byte order mark. Save it as UTF-8 without a byte order mark (BOM).';
  if (/^[\[\]{}],?$/.test(text) || /[,{\[:]$/.test(text)) return 'Each row must be a complete JSON object on one line. This looks like JSON spread over several lines: write each object on a single line.';
  if (text.startsWith('{') && text.includes("'") && !text.includes('"')) return 'JSON needs double quotes around field names and text. Replace the single quotes.';
  if (!text.startsWith('{')) return 'Each line must be one JSON object that starts with { and ends with }. Remove headers, comments and other text.';
  return 'Check this line for a missing quote, comma or bracket, a trailing comma, or a line break inside a text value (write it as \\n).';
}

function megabytes(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return Number.isInteger(mb) ? `${mb} MB` : `${bytes.toLocaleString('en-US')} bytes`;
}

function rowProblems(row: Record<string, unknown>, fields: CheckerFields, requireGroups: boolean): { messages: [string, string][]; chat: boolean; group: string | null } {
  const found: [string, string][] = [];
  const groupValue = own(row, fields.group);
  const hasGroup = groupValue !== null && groupValue !== undefined && !(typeof groupValue === 'string' && BLANK.test(groupValue));
  if (!hasGroup && requireGroups) found.push([`missing group key ${quoted(fields.group)}`, `Add a non-empty ${quoted(fields.group)} value to this row. Rows that belong together, such as several rows from one document, share a value. ${fieldList(row)}`]);

  const messages = own(row, 'messages');
  const chat = messages !== null && messages !== undefined;
  if (chat) {
    if (!Array.isArray(messages) || messages.length === 0) {
      found.push([CHECKER_MESSAGES.messagesList, 'Give "messages" a list with at least one message, each an object with a "role" and "content".']);
    } else {
      const last = messages[messages.length - 1];
      const endsWithAssistant = isObject(last) && own(last, 'role') === 'assistant';
      if (!endsWithAssistant) found.push([CHECKER_MESSAGES.lastAssistant, 'Make the last message in the list the assistant reply the model should learn to produce: {"role": "assistant", "content": "…"}.']);
      if (messages.some((message) => !isObject(message) || !(ROLES as readonly unknown[]).includes(own(message, 'role')))) {
        found.push([CHECKER_MESSAGES.role, 'Every message must be an object whose "role" is system, user, assistant or tool, in lower case.']);
      }
      if (Object.prototype.hasOwnProperty.call(row, 'tools')) {
        const tools = row.tools;
        if (!Array.isArray(tools) || tools.some((tool) => !isObject(tool))) found.push([CHECKER_MESSAGES.tools, 'Make "tools" a list of tool definition objects, or remove the field from this row.']);
      }
      if (endsWithAssistant) {
        const content = own(last, 'content');
        if (!hasText(truthy(content) ? content : own(last, 'tool_calls'))) {
          found.push([`missing or empty ${quoted('assistant content or tool_calls')}`, 'Give the final assistant message non-empty "content" (text), or a "tool_calls" list. Content that is only spaces counts as empty.']);
        }
      }
    }
  } else {
    for (const field of [fields.input, fields.expected]) {
      if (!hasText(own(row, field))) {
        found.push([`missing or empty ${quoted(field)}`, `Fill in ${quoted(field)} with text, a JSON object or a list. Numbers, true, false and null are not accepted on their own. ${fieldList(row)}`]);
      }
    }
  }
  return { messages: found, chat, group: hasGroup ? groupText(groupValue) : null };
}

/** An input or expected value that is an object or a list, not text. Python's str() would turn it into invalid JSON. */
const holdsBareJson = (row: Record<string, unknown>, fields: CheckerFields): boolean =>
  [fields.input, fields.expected].some((field) => { const value = own(row, field); return typeof value === 'object' && value !== null; });

const bareJsonWarning = (fields: CheckerFields): Warning => ({
  code: 'json-not-text',
  rows: 0,
  lines: [],
  message: `${quoted(fields.input)} or ${quoted(fields.expected)} holds a bare JSON object or list`,
  fix: 'A model is trained on text, and a trainer may convert this with single quotes, True and None, which is not valid JSON. Attempts does. Store the JSON as text: json.dumps(value) in Python, JSON.stringify(value) in JavaScript.',
});

/** Trims the field names; an empty one keeps the default. */
export function resolveFields(raw: Partial<Record<keyof CheckerFields, string | null | undefined>> = {}): CheckerFields {
  const pick = (key: keyof CheckerFields) => (raw[key] ?? '').trim() || DEFAULT_FIELDS[key];
  return { input: pick('input'), expected: pick('expected'), group: pick('group') };
}

/** One check in progress: lines go in one at a time, in order, and `finish` gives the result. */
type Session = { line(text: string): void; finish(): CheckResult };

function session(fields: CheckerFields, set: Settings, first: Problem[] = []): Session {
  const problems: Problem[] = [];
  let problemCount = 0;
  const add = (row: number | null, line: number | null, message: string, fix: string) => {
    problemCount += 1;
    if (problems.length < set.maxProblems) problems.push({ row, line, message, fix });
  };
  for (const problem of first) add(problem.row, problem.line, problem.message, problem.fix);

  const groups = new Set<string>();
  let index = 0;
  let rows = 0;
  let chatRows = 0;
  let pairRows = 0;
  const bareJson = bareJsonWarning(fields);

  return {
    line(line: string) {
      index += 1;
      if (BLANK.test(line)) return;
      rows += 1;
      let value: unknown;
      try {
        value = JSON.parse(line);
      } catch {
        add(rows, index, CHECKER_MESSAGES.invalidJson, invalidJsonFix(line, index === 1));
        return;
      }
      if (!isObject(value)) {
        add(rows, index, CHECKER_MESSAGES.notObject, Array.isArray(value)
          ? 'This line is a JSON array. Write each item of the array as its own line, without the surrounding [ ] and without commas between lines.'
          : 'This line is a single value. Every line must be a {…} object with the fields of one example.');
        return;
      }
      const checked = rowProblems(value, fields, set.requireGroups);
      if (checked.chat) chatRows += 1; else pairRows += 1;
      if (checked.group !== null) groups.add(checked.group);
      if (!checked.chat && holdsBareJson(value, fields)) {
        bareJson.rows += 1;
        if (bareJson.lines.length < MAX_WARNING_LINES) bareJson.lines.push(index);
      }
      for (const [message, fix] of checked.messages) add(rows, index, message, fix);
    },
    finish() {
      if (rows === 0) add(null, null, CHECKER_MESSAGES.empty, 'Add at least one line. Each line is one example.');
      else if (set.requireGroups && groups.size < set.minGroups) {
        const message = set.minGroups === MIN_GROUPS ? CHECKER_MESSAGES.groups : `Need at least ${set.minGroups} distinct group keys`;
        add(null, null, message, `Found ${groups.size} distinct ${quoted(fields.group)} ${groups.size === 1 ? 'value' : 'values'}. The data is split by group into training, validation and test, and each split needs at least one group. Add more groups, or give unrelated rows their own values.`);
      }
      const format: DetectedFormat = chatRows > 0 && pairRows > 0 ? 'mixed' : chatRows > 0 ? 'chat' : pairRows > 0 ? 'input-expected' : 'none';
      return { rows, format, groups: groups.size, problems, problemCount, truncated: problemCount > problems.length, accepted: problemCount === 0, warnings: bareJson.rows > 0 ? [bareJson] : [] };
    },
  };
}

/** Checks JSONL text. Every problem is counted; the first `maxProblems` are kept, in file order. */
export function checkJsonl(text: string, rawFields?: Partial<CheckerFields>, options: CheckOptions = {}): CheckResult {
  const check = session(resolveFields(rawFields), settings(options));
  for (const line of text.split(LINE_BREAK)) check.line(line);
  return check.finish();
}

function nameAndSizeProblems(name: string | null, size: number | null, set: Settings): Problem[] {
  const found: Problem[] = [];
  if (name !== null && set.requireJsonlExtension) {
    const base = name.split(/[\\/]/).pop() ?? '';
    if (!/^.+\.jsonl$/i.test(base)) found.push({ row: null, line: null, message: CHECKER_MESSAGES.extension, fix: 'The file name must end in .jsonl, with one JSON object per line. Rename the file, or export it again as JSONL.' });
  }
  if (size !== null && size <= 0) found.push({ row: null, line: null, message: CHECKER_MESSAGES.empty, fix: 'Choose a file that has at least one line. Each line is one example.' });
  if (size !== null && size > set.maxFileBytes) {
    const limit = megabytes(set.maxFileBytes);
    const message = set.maxFileBytes === MAX_FILE_BYTES ? CHECKER_MESSAGES.tooLarge : `Choose a non-empty JSONL dataset up to ${limit}.`;
    found.push({ row: null, line: null, message, fix: `A dataset file can be up to ${limit}. Split the file, or raise the limit if the place you train accepts larger files.` });
  }
  return found;
}

/** The checks on a file before its contents are read: the name, and the size limits. */
export function fileProblems(name: string, size: number, options: CheckOptions = {}): Problem[] {
  return nameAndSizeProblems(name, size, settings(options));
}

/** The file's text when its bytes are valid UTF-8, else null. A byte order mark is kept, so the line check reports it. */
export function decodeUtf8(bytes: ArrayBuffer | Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
}

export const encodingProblem = (): Problem => ({ row: null, line: null, message: CHECKER_MESSAGES.encoding, fix: 'Save the file again as UTF-8. Spreadsheet and Windows exports often use another encoding by default.' });

const unread = (first: Problem[], set: Settings): CheckResult => {
  const problems = first.slice(0, set.maxProblems);
  return { rows: 0, format: 'none', groups: 0, problems, problemCount: first.length, truncated: first.length > problems.length, accepted: false, warnings: [] };
};

/**
 * Checks a file held in memory: name and size first, then the encoding, then the rows. `read` is called only for a
 * file that is not empty and not over the size limit, so an oversized file is never loaded.
 */
export function checkFile(name: string, size: number, read: () => ArrayBuffer | Uint8Array, rawFields?: Partial<CheckerFields>, options: CheckOptions = {}): CheckResult {
  const set = settings(options);
  const first = nameAndSizeProblems(name, size, set);
  const readable = size > 0 && size <= set.maxFileBytes;
  const text = readable ? decodeUtf8(read()) : null;
  if (readable && text === null) first.push(encodingProblem());
  if (text === null) return unread(first, set);
  const check = session(resolveFields(rawFields), set, first);
  for (const line of text.split(LINE_BREAK)) check.line(line);
  return check.finish();
}

const LINE_BREAKS = new RegExp(LINE_BREAK.source, 'g');

/**
 * Splits text that arrives in pieces into the same lines as one split of the whole text. A "\r" at the end of a piece
 * waits for the next piece, because it may be the first half of "\r\n".
 */
function lineSplitter(emit: (line: string) => void): { push(text: string): void; end(): void } {
  // The pieces of the line that has not ended yet. They are joined once, when it ends, so a very long line is not
  // copied again for every piece that arrives.
  let parts: string[] = [];
  let heldReturn = false;
  const finish = () => {
    emit(parts.length === 1 ? parts[0] : parts.join(''));
    parts = [];
  };
  return {
    push(text: string) {
      if (text === '') return;
      let start = 0;
      if (heldReturn) {
        heldReturn = false;
        finish();
        if (text.charCodeAt(0) === 0x0a) start = 1;
      }
      LINE_BREAKS.lastIndex = start;
      for (let match = LINE_BREAKS.exec(text); match !== null; match = LINE_BREAKS.exec(text)) {
        parts.push(text.slice(start, match.index));
        if (match[0] === '\r' && match.index === text.length - 1) {
          heldReturn = true;
          return;
        }
        finish();
        start = LINE_BREAKS.lastIndex;
      }
      parts.push(text.slice(start));
    },
    end() {
      if (heldReturn) finish();
      heldReturn = false;
      finish();
    },
  };
}

export type FileCheck = {
  /** False when the name and size already decide the result, so there is nothing to read. */
  readonly wantsBytes: boolean;
  /** The next bytes of the file, in order. Returns false once no more bytes are needed. */
  push(bytes: Uint8Array): boolean;
  end(): CheckResult;
};

/**
 * Checks a file piece by piece, so it never has to be held in memory as one text. The result is the same as
 * `checkFile` gives for the same name, size and bytes. Pass `size: null` when the size is not known in advance (a
 * pipe): the bytes are counted as they arrive. Pass `name: null` for input that has no file name.
 */
export function createFileCheck(file: { name: string | null; size: number | null }, rawFields?: Partial<CheckerFields>, options: CheckOptions = {}): FileCheck {
  const set = settings(options);
  const first = nameAndSizeProblems(file.name, file.size, set);
  const size = file.size;
  const sizeKnown = size !== null;
  const readable = size === null || (size > 0 && size <= set.maxFileBytes);
  let wantsBytes = readable;
  let badEncoding = false;
  let tooLarge = false;
  let received = 0;
  const check = session(resolveFields(rawFields), set, first);
  const lines = lineSplitter((line) => check.line(line));
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  const decode = (bytes?: Uint8Array) => {
    try {
      lines.push(bytes ? decoder.decode(bytes, { stream: true }) : decoder.decode());
    } catch {
      badEncoding = true;
      wantsBytes = false;
    }
  };

  return {
    get wantsBytes() { return wantsBytes; },
    push(bytes: Uint8Array) {
      if (!wantsBytes) return false;
      received += bytes.length;
      if (!sizeKnown && received > set.maxFileBytes) {
        tooLarge = true;
        wantsBytes = false;
        return false;
      }
      decode(bytes);
      return wantsBytes;
    },
    end() {
      if (!sizeKnown) {
        if (tooLarge) return unread([...first, ...nameAndSizeProblems(null, received, set)], set);
        if (received === 0) return unread([...first, ...nameAndSizeProblems(null, 0, set)], set);
      } else if (!readable) {
        return unread(first, set);
      }
      if (!badEncoding) decode();
      if (badEncoding) return unread([...first, encodingProblem()], set);
      lines.end();
      return check.finish();
    },
  };
}

/** "Row 2", with the line when blank lines make it differ, or "File" for a problem with the whole dataset. */
export function problemLocation(problem: Pick<Problem, 'row' | 'line'>): string {
  if (problem.row === null) return 'File';
  return problem.line !== null && problem.line !== problem.row ? `Row ${problem.row} (line ${problem.line})` : `Row ${problem.row}`;
}

const FORMAT_LABELS: Record<DetectedFormat, string> = {
  'input-expected': 'Input and expected output',
  chat: 'Chat messages',
  mixed: 'Both formats in one file',
  none: 'None detected',
};
const count = (value: number) => value.toLocaleString('en-US');

export function summaryLines(result: CheckResult): { verdict: string; rows: string; format: string; groups: string; problems: string } {
  return {
    verdict: result.accepted ? 'Passes every check' : 'Would be refused',
    rows: count(result.rows),
    format: FORMAT_LABELS[result.format],
    groups: count(result.groups),
    problems: count(result.problemCount),
  };
}
