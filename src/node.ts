// Reading from disk or a stream, for Node. The checks themselves are in index.ts; this file only feeds them bytes.
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createFileCheck } from './index.js';
import type { CheckOptions, CheckResult, CheckerFields } from './index.js';

export * from './index.js';

/**
 * Checks a stream of bytes. With `size` the result is the one `checkFile` gives; without it (a pipe) the bytes are
 * counted as they arrive. The stream is closed as soon as the result is decided.
 */
export async function checkStream(
  stream: AsyncIterable<Uint8Array> & { destroy?: () => void },
  file: { name: string | null; size: number | null },
  fields?: Partial<CheckerFields>,
  options?: CheckOptions,
): Promise<CheckResult> {
  const check = createFileCheck(file, fields, options);
  if (check.wantsBytes) {
    for await (const chunk of stream) {
      if (!check.push(chunk)) break;
    }
  }
  stream.destroy?.();
  return check.end();
}

/**
 * Checks a file on disk, reading it in pieces: the whole file is never held as one text. A file over the size limit
 * is not opened. Rejects when the path cannot be read or is not a regular file.
 */
export async function checkPath(path: string, fields?: Partial<CheckerFields>, options?: CheckOptions): Promise<CheckResult> {
  const info = await stat(path);
  if (!info.isFile()) throw Object.assign(new Error(`not a file: ${path}`), { code: info.isDirectory() ? 'EISDIR' : 'EINVAL' });
  const check = createFileCheck({ name: path, size: info.size }, fields, options);
  if (!check.wantsBytes) return check.end();
  // The size is the one read above. If the file grows while it is read, the extra bytes are checked too.
  const stream = createReadStream(path);
  try {
    for await (const chunk of stream) {
      if (!check.push(chunk as Uint8Array)) break;
    }
  } finally {
    stream.destroy();
  }
  return check.end();
}
