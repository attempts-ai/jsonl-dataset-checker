import type { CheckOptions, CheckerFields } from './index.js';
import type { FileReport } from './format.js';
export declare const EXIT_OK = 0;
export declare const EXIT_PROBLEMS = 1;
export declare const EXIT_USAGE = 2;
export declare const USAGE: string;
export declare class UsageError extends Error {
}
export type Parsed = {
    files: string[];
    fields: Partial<CheckerFields>;
    options: CheckOptions;
    json: boolean;
    help: boolean;
    version: boolean;
};
export declare function parseArgs(argv: string[]): Parsed;
export type Io = {
    stdout: {
        write(text: string): unknown;
        isTTY?: boolean;
    };
    stderr: {
        write(text: string): unknown;
    };
    stdin: AsyncIterable<Uint8Array>;
    env: Record<string, string | undefined>;
    cwd: string;
};
/** Checks each target in order. A file that cannot be read is reported and the rest are still checked. */
export declare function checkTargets(targets: string[], fields: Partial<CheckerFields>, options: CheckOptions, stdin: AsyncIterable<Uint8Array>): Promise<FileReport[]>;
export declare function exitCode(reports: FileReport[]): number;
export declare function main(argv: string[], io: Io): Promise<number>;
