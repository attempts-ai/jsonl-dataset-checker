// Turning results into text for a terminal. Nothing here reads or writes.
import type { CheckResult, DetectedFormat, Problem, Warning } from './index.js';

export type FileReport = { file: string; result: CheckResult } | { file: string; error: string };

const FORMATS: Record<DetectedFormat, string> = {
  'input-expected': 'input and expected output',
  chat: 'chat messages',
  mixed: 'both formats in one file',
  none: 'none detected',
};

/**
 * Dataset text reaches the output through field names and file names. Control characters in it could move the cursor,
 * recolour the terminal or, in a CI log, start a line that the runner reads as a command, so they are shown as \xNN.
 */
export function printable(text: string): string {
  return text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, (char) => {
    const code = char.charCodeAt(0);
    return code > 0xff ? `\\u${code.toString(16).padStart(4, '0')}` : `\\x${code.toString(16).padStart(2, '0')}`;
  });
}

/** Colour only for a terminal, and never when NO_COLOR is set to anything (https://no-color.org/). */
export function wantsColor(stream: { isTTY?: boolean }, env: Record<string, string | undefined>): boolean {
  if (!stream.isTTY) return false;
  if (env.NO_COLOR !== undefined && env.NO_COLOR !== '') return false;
  return env.TERM !== 'dumb';
}

type Paint = (code: string, text: string) => string;
const painter = (color: boolean): Paint => (code, text) => (color ? `\u001b[${code}m${text}\u001b[0m` : text);
const plural = (value: number, word: string) => `${value.toLocaleString('en-US')} ${word}${value === 1 ? '' : 's'}`;

export function where(file: string, problem: Pick<Problem, 'row' | 'line'>): string {
  if (problem.row === null || problem.line === null) return file;
  return `${file}:${problem.line}`;
}

export function summaryLine(result: CheckResult): string {
  return `${plural(result.rows, 'row')}, ${plural(result.groups, 'group')}, format: ${FORMATS[result.format]}, ${plural(result.problemCount, 'problem')}${result.warnings.length > 0 ? `, ${plural(result.warnings.length, 'warning')}` : ''}`;
}

/** "3 rows (lines 2, 5, 9)", with the number left out when only the first lines are kept. */
export function warningRows({ rows, lines }: Pick<Warning, 'rows' | 'lines'>): string {
  const more = rows > lines.length ? ` and ${(rows - lines.length).toLocaleString('en-US')} more` : '';
  return `${plural(rows, 'row')} (${rows === 1 ? 'line' : 'lines'} ${lines.join(', ')}${more})`;
}

export function formatReport(report: FileReport, color: boolean): string {
  const paint = painter(color);
  const file = printable(report.file);
  if ('error' in report) return `${paint('1;31', 'ERROR')} ${paint('1', file)}\n      ${printable(report.error)}\n`;
  const { result } = report;
  const lines = [`${result.accepted ? paint('1;32', 'PASS') : paint('1;31', 'FAIL')}  ${paint('1', file)}`, `      ${paint('2', summaryLine(result))}`];
  for (const problem of result.problems) {
    const row = problem.row === null ? 'file' : `row ${problem.row}`;
    lines.push('', `  ${paint('36', where(file, problem))}  ${paint('2', row)}  ${paint('31', printable(problem.message))}`, `      ${printable(problem.fix)}`);
  }
  if (result.truncated) lines.push('', `  ${paint('2', `… and ${plural(result.problemCount - result.problems.length, 'more problem')}. Raise --max-problems to list them.`)}`);
  for (const warning of result.warnings) {
    lines.push('', `  ${paint('36', `${file}:${warning.lines[0]}`)}  ${paint('33', `warning  ${printable(warning.message)}`)}: ${warningRows(warning)}`, `      ${printable(warning.fix)}`);
  }
  return `${lines.join('\n')}\n`;
}

export function formatTotals(reports: FileReport[], color: boolean): string {
  const paint = painter(color);
  const failed = reports.filter((report) => 'result' in report && !report.result.accepted).length;
  const errors = reports.filter((report) => 'error' in report).length;
  const passed = reports.length - failed - errors;
  const parts = [`${passed} passed`];
  if (failed) parts.push(`${failed} failed`);
  if (errors) parts.push(`${errors} could not be read`);
  return `${paint(failed || errors ? '1;31' : '1;32', `${plural(reports.length, 'file')} checked: ${parts.join(', ')}.`)}\n`;
}

export function jsonReport(version: string, reports: FileReport[]): string {
  const files = reports.map((report) => ('error' in report
    ? { file: report.file, ok: false, error: report.error }
    : { file: report.file, ok: report.result.accepted, ...report.result }));
  return `${JSON.stringify({ version, ok: files.every((file) => file.ok), files }, null, 2)}\n`;
}
