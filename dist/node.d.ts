import type { CheckOptions, CheckResult, CheckerFields } from './index.js';
export * from './index.js';
/**
 * Checks a stream of bytes. With `size` the result is the one `checkFile` gives; without it (a pipe) the bytes are
 * counted as they arrive. The stream is closed as soon as the result is decided.
 */
export declare function checkStream(stream: AsyncIterable<Uint8Array> & {
    destroy?: () => void;
}, file: {
    name: string | null;
    size: number | null;
}, fields?: Partial<CheckerFields>, options?: CheckOptions): Promise<CheckResult>;
/**
 * Checks a file on disk, reading it in pieces: the whole file is never held as one text. A file over the size limit
 * is not opened. Rejects when the path cannot be read or is not a regular file.
 */
export declare function checkPath(path: string, fields?: Partial<CheckerFields>, options?: CheckOptions): Promise<CheckResult>;
