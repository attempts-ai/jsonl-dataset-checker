export type CheckerFields = {
    input: string;
    expected: string;
    group: string;
};
/** The field names Attempts starts with. */
export declare const DEFAULT_FIELDS: CheckerFields;
/** Attempts' upload limit: 50 MB. */
export declare const MAX_FILE_BYTES: number;
/** Problems kept in the result by default; the total is still counted. */
export declare const MAX_PROBLEMS_SHOWN = 50;
/** Attempts splits a dataset by group into training, validation and test, so it needs 3 groups. */
export declare const MIN_GROUPS = 3;
export declare const ROLES: readonly ["system", "user", "assistant", "tool"];
/** Messages that have no field name or limit in them, as Attempts words them on upload. */
export declare const CHECKER_MESSAGES: {
    readonly extension: "Use a JSONL dataset.";
    readonly tooLarge: "Choose a non-empty JSONL dataset up to 50 MB.";
    readonly encoding: "Dataset must be UTF-8 encoded";
    readonly empty: "The dataset is empty.";
    readonly invalidJson: "Invalid JSON";
    readonly notObject: "Each JSONL line must be an object";
    readonly messagesList: "'messages' must be a non-empty list";
    readonly lastAssistant: "'messages' must end with an assistant message";
    readonly role: "invalid message role";
    readonly tools: "tools must be a list of objects";
    readonly groups: "Need at least 3 distinct group keys to create train/val/test splits";
};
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
export declare const MAX_WARNING_LINES = 5;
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
/** Trims the field names; an empty one keeps the default. */
export declare function resolveFields(raw?: Partial<Record<keyof CheckerFields, string | null | undefined>>): CheckerFields;
/** Checks JSONL text. Every problem is counted; the first `maxProblems` are kept, in file order. */
export declare function checkJsonl(text: string, rawFields?: Partial<CheckerFields>, options?: CheckOptions): CheckResult;
/** The checks on a file before its contents are read: the name, and the size limits. */
export declare function fileProblems(name: string, size: number, options?: CheckOptions): Problem[];
/** The file's text when its bytes are valid UTF-8, else null. A byte order mark is kept, so the line check reports it. */
export declare function decodeUtf8(bytes: ArrayBuffer | Uint8Array): string | null;
export declare const encodingProblem: () => Problem;
/**
 * Checks a file held in memory: name and size first, then the encoding, then the rows. `read` is called only for a
 * file that is not empty and not over the size limit, so an oversized file is never loaded.
 */
export declare function checkFile(name: string, size: number, read: () => ArrayBuffer | Uint8Array, rawFields?: Partial<CheckerFields>, options?: CheckOptions): CheckResult;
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
export declare function createFileCheck(file: {
    name: string | null;
    size: number | null;
}, rawFields?: Partial<CheckerFields>, options?: CheckOptions): FileCheck;
/** "Row 2", with the line when blank lines make it differ, or "File" for a problem with the whole dataset. */
export declare function problemLocation(problem: Pick<Problem, 'row' | 'line'>): string;
export declare function summaryLines(result: CheckResult): {
    verdict: string;
    rows: string;
    format: string;
    groups: string;
    problems: string;
};
