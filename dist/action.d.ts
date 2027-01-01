import type { FileReport } from './format.js';
import type { CheckOptions, CheckerFields } from './index.js';
/** GitHub shows at most 10 error annotations from one step; the log keeps every problem. */
export declare const DEFAULT_ANNOTATIONS = 10;
/** One workflow command, such as ::error file=data.jsonl,line=3::message */
export declare function command(name: string, properties: Record<string, string | number | undefined>, message: string): string;
type Env = Record<string, string | undefined>;
export type ActionInputs = {
    patterns: string[];
    fields: Partial<CheckerFields>;
    options: CheckOptions;
    annotations: number;
};
export declare function readInputs(env: Env): ActionInputs;
/** The log lines for the reports: a summary per file, then one annotation per problem up to the limit, and
 *  one per kind of warning, which GitHub counts apart from errors. */
export declare function annotate(reports: FileReport[], annotations: number, repoPath: (file: string) => string): string[];
export declare function stepSummary(reports: FileReport[]): string;
export type ActionIo = {
    env: Env;
    cwd: string;
    log(line: string): void;
};
export declare function run(io: ActionIo): Promise<number>;
export {};
