import type { CheckResult, Problem, Warning } from './index.js';
export type FileReport = {
    file: string;
    result: CheckResult;
} | {
    file: string;
    error: string;
};
/**
 * Dataset text reaches the output through field names and file names. Control characters in it could move the cursor,
 * recolour the terminal or, in a CI log, start a line that the runner reads as a command, so they are shown as \xNN.
 */
export declare function printable(text: string): string;
/** Colour only for a terminal, and never when NO_COLOR is set to anything (https://no-color.org/). */
export declare function wantsColor(stream: {
    isTTY?: boolean;
}, env: Record<string, string | undefined>): boolean;
export declare function where(file: string, problem: Pick<Problem, 'row' | 'line'>): string;
export declare function summaryLine(result: CheckResult): string;
/** "3 rows (lines 2, 5, 9)", with the number left out when only the first lines are kept. */
export declare function warningRows({ rows, lines }: Pick<Warning, 'rows' | 'lines'>): string;
export declare function formatReport(report: FileReport, color: boolean): string;
export declare function formatTotals(reports: FileReport[], color: boolean): string;
export declare function jsonReport(version: string, reports: FileReport[]): string;
