// The GitHub Action entry point. It reads its inputs from JDC_* environment variables (set by action.yml), checks the
// files the patterns match, and reports each problem as an annotation on its file and line.
import { appendFileSync, realpathSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkTargets, exitCode, UsageError } from './cli.js';
import { expandPatterns } from './glob.js';
import { printable, summaryLine, warningRows } from './format.js';
/** GitHub shows at most 10 error annotations from one step; the log keeps every problem. */
export const DEFAULT_ANNOTATIONS = 10;
const escapeData = (text) => text.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
const escapeProperty = (text) => escapeData(text).replace(/:/g, '%3A').replace(/,/g, '%2C');
/** One workflow command, such as ::error file=data.jsonl,line=3::message */
export function command(name, properties, message) {
    const list = Object.entries(properties).filter(([, value]) => value !== undefined && value !== '').map(([key, value]) => `${key}=${escapeProperty(String(value))}`).join(',');
    return `::${name}${list ? ` ${list}` : ''}::${escapeData(message)}`;
}
const input = (env, name) => (env[`JDC_${name}`] ?? '').trim();
function flag(env, name, fallback) {
    const value = input(env, name).toLowerCase();
    if (value === '')
        return fallback;
    if (value === 'true')
        return true;
    if (value === 'false')
        return false;
    throw new UsageError(`${name.toLowerCase().replace(/_/g, '-')} must be true or false`);
}
function whole(env, name) {
    const value = input(env, name);
    if (value === '')
        return undefined;
    if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)))
        throw new UsageError(`${name.toLowerCase().replace(/_/g, '-')} must be a whole number, 0 or more`);
    return Number(value);
}
export function readInputs(env) {
    const patterns = input(env, 'FILES').split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== '' && !line.startsWith('#'));
    if (patterns.length === 0)
        throw new UsageError('the "files" input is empty: give at least one file or pattern');
    const megabytes = whole(env, 'MAX_SIZE_MB');
    return {
        patterns,
        fields: { input: input(env, 'INPUT_FIELD'), expected: input(env, 'EXPECTED_FIELD'), group: input(env, 'GROUP_FIELD') },
        options: {
            requireGroups: flag(env, 'GROUPS', true),
            requireJsonlExtension: !flag(env, 'ANY_EXTENSION', false),
            minGroups: whole(env, 'MIN_GROUPS'),
            maxProblems: whole(env, 'MAX_PROBLEMS'),
            maxFileBytes: megabytes === undefined ? undefined : megabytes * 1024 * 1024,
        },
        annotations: whole(env, 'MAX_ANNOTATIONS') ?? DEFAULT_ANNOTATIONS,
    };
}
/** The log lines for the reports: a summary per file, then one annotation per problem up to the limit, and
 *  one per kind of warning, which GitHub counts apart from errors. */
export function annotate(reports, annotations, repoPath) {
    const lines = [];
    let used = 0;
    let warned = 0;
    for (const report of reports) {
        const file = repoPath(report.file);
        if ('error' in report) {
            lines.push(command('error', { file, title: 'JSONL dataset checker' }, `Could not read ${report.file}: ${report.error}`));
            continue;
        }
        const { result } = report;
        lines.push(`${result.accepted ? 'PASS' : 'FAIL'}  ${printable(report.file)}  (${summaryLine(result)})`);
        for (const problem of result.problems) {
            const place = problem.row === null ? 'File' : `Row ${problem.row}`;
            const text = `${place}: ${printable(problem.message)}. ${printable(problem.fix)}`;
            if (used < annotations) {
                used += 1;
                lines.push(command('error', { file, line: problem.line ?? undefined, title: `JSONL dataset: ${printable(problem.message)}` }, text));
            }
            else {
                lines.push(`  ${printable(report.file)}${problem.line === null ? '' : `:${problem.line}`}  ${text}`);
            }
        }
        if (result.truncated)
            lines.push(`  … and ${result.problemCount - result.problems.length} more in ${printable(report.file)}. Raise max-problems to list them.`);
        for (const warning of result.warnings) {
            const text = `${warningRows(warning)}. ${printable(warning.fix)}`;
            if (warned < annotations) {
                warned += 1;
                lines.push(command('warning', { file, line: warning.lines[0], title: `JSONL dataset: ${printable(warning.message)}` }, text));
            }
            else {
                lines.push(`  ${printable(report.file)}:${warning.lines[0]}  Warning: ${printable(warning.message)}: ${text}`);
            }
        }
    }
    return lines;
}
const cell = (text) => printable(text).replace(/[|<>&`\\[\]]/g, (char) => `&#${char.charCodeAt(0)};`);
export function stepSummary(reports) {
    const rows = reports.map((report) => ('error' in report
        ? `| ${cell(report.file)} | Could not be read | | | |`
        : `| ${cell(report.file)} | ${report.result.accepted ? 'Pass' : 'Fail'} | ${report.result.rows} | ${report.result.groups} | ${report.result.problemCount} |`));
    return ['### JSONL dataset checker', '', '| File | Result | Rows | Groups | Problems |', '| --- | --- | ---: | ---: | ---: |', ...rows, ''].join('\n');
}
export async function run(io) {
    let inputs;
    try {
        inputs = readInputs(io.env);
    }
    catch (error) {
        if (!(error instanceof UsageError))
            throw error;
        io.log(command('error', { title: 'JSONL dataset checker' }, error.message));
        return 2;
    }
    const files = expandPatterns(inputs.patterns, io.cwd);
    if (files.length === 0) {
        io.log(command('error', { title: 'JSONL dataset checker' }, `No file matches: ${inputs.patterns.join(', ')}`));
        return 2;
    }
    // Both ends are resolved through links, so a linked checkout folder does not turn into ../ paths.
    const real = (path) => { try {
        return realpathSync(path);
    }
    catch {
        return path;
    } };
    const workspace = real(io.env.GITHUB_WORKSPACE || io.cwd);
    const repoPath = (file) => {
        const path = relative(workspace, real(resolve(io.cwd, file))).replace(/\\/g, '/');
        return path.startsWith('..') || isAbsolute(path) ? file : path;
    };
    const targets = files.map((file) => (isAbsolute(file) ? file : resolve(io.cwd, file)));
    const checked = await checkTargets(targets, inputs.fields, inputs.options, (async function* none() { })());
    const reports = checked.map((report, index) => ({ ...report, file: files[index] }));
    for (const line of annotate(reports, inputs.annotations, repoPath))
        io.log(line);
    const failed = reports.filter((report) => 'result' in report && !report.result.accepted).length;
    const problems = reports.reduce((sum, report) => sum + ('result' in report ? report.result.problemCount : 0), 0);
    if (io.env.GITHUB_OUTPUT)
        appendFileSync(io.env.GITHUB_OUTPUT, `files-checked=${reports.length}\nfiles-failed=${failed}\nproblems=${problems}\n`);
    if (io.env.GITHUB_STEP_SUMMARY)
        appendFileSync(io.env.GITHUB_STEP_SUMMARY, stepSummary(reports));
    io.log(`${reports.length} checked, ${failed} failed, ${problems} problems.`);
    return exitCode(reports);
}
// Run only when this file is the program, not when a test imports it.
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    run({ env: process.env, cwd: process.cwd(), log: (line) => process.stdout.write(`${line}\n`) }).then((code) => { process.exitCode = code; }, (error) => {
        process.stdout.write(`${command('error', { title: 'JSONL dataset checker' }, error instanceof Error ? error.message : String(error))}\n`);
        process.exitCode = 2;
    });
}
