// The command line: jsonl-dataset-checker <file...>
import { checkPath, checkStream, DEFAULT_FIELDS, MAX_FILE_BYTES, MAX_PROBLEMS_SHOWN, MIN_GROUPS } from './node.js';
import { expandPatterns, hasGlob } from './glob.js';
import { formatReport, formatTotals, jsonReport, wantsColor } from './format.js';
import { packageVersion } from './version.js';
export const EXIT_OK = 0;
export const EXIT_PROBLEMS = 1;
export const EXIT_USAGE = 2;
export const USAGE = `Usage: jsonl-dataset-checker [options] <file...>

Checks fine-tuning datasets in JSONL: one JSON object per line, either an input
with its expected output, or a chat "messages" list that ends with an assistant
message. Lists every problem with its line, its row and a fix.

Arguments:
  <file...>                 Files to check. Globs are expanded (quote them to
                            stop the shell doing it). Use - for standard input.

Options:
  --input-field <name>      Field holding the input.          Default: ${DEFAULT_FIELDS.input}
  --expected-field <name>   Field holding the expected output. Default: ${DEFAULT_FIELDS.expected}
  --group-field <name>      Field that groups related rows.    Default: ${DEFAULT_FIELDS.group}
  --no-groups               Skip the group rules: no group field needed, and
                            no minimum number of groups.
  --min-groups <n>          Distinct group values needed.      Default: ${MIN_GROUPS}
  --max-size <size>         Largest file accepted: bytes, or a number followed
                            by KB, MB or GB.                   Default: ${MAX_FILE_BYTES / (1024 * 1024)}MB
  --any-extension           Accept file names that do not end in .jsonl.
  --max-problems <n>        Problems listed per file; all are counted.
                                                               Default: ${MAX_PROBLEMS_SHOWN}
  --json                    Print the results as JSON.
  -h, --help                Show this help.
  -v, --version             Show the version.

The defaults are the rules Attempts (https://attempts.ai/) applies on upload.

Exit codes:
  0  every file passes
  1  at least one file has problems
  2  the command could not run: bad arguments, or a file that cannot be read
A warning does not change the exit code.
`;
export class UsageError extends Error {
}
function wholeNumber(flag, value) {
    if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)))
        throw new UsageError(`${flag} needs a whole number, 0 or more (got "${value}")`);
    return Number(value);
}
function sizeInBytes(flag, value) {
    const match = /^(\d+(?:\.\d+)?)\s*(b|kb|mb|gb)?$/i.exec(value);
    if (!match)
        throw new UsageError(`${flag} needs a size such as 52428800, 50MB or 1GB (got "${value}")`);
    const unit = { b: 1, kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3 }[(match[2] ?? 'b').toLowerCase()];
    const bytes = Math.floor(Number(match[1]) * unit);
    if (!Number.isSafeInteger(bytes))
        throw new UsageError(`${flag} is too large (got "${value}")`);
    return bytes;
}
export function parseArgs(argv) {
    const parsed = { files: [], fields: {}, options: {}, json: false, help: false, version: false };
    const valued = new Set(['--input-field', '--expected-field', '--group-field', '--max-problems', '--min-groups', '--max-size']);
    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        if (arg === '--') {
            parsed.files.push(...argv.slice(i + 1));
            break;
        }
        if (arg === '-' || !arg.startsWith('-')) {
            parsed.files.push(arg);
            continue;
        }
        const equals = arg.startsWith('--') ? arg.indexOf('=') : -1;
        const flag = equals === -1 ? arg : arg.slice(0, equals);
        let value = equals === -1 ? undefined : arg.slice(equals + 1);
        if (valued.has(flag)) {
            if (value === undefined) {
                i += 1;
                value = argv[i];
                if (value === undefined)
                    throw new UsageError(`${flag} needs a value`);
            }
        }
        else if (value !== undefined) {
            throw new UsageError(`${flag} does not take a value`);
        }
        const text = value ?? '';
        const named = () => {
            if (text.trim() === '')
                throw new UsageError(`${flag} needs a field name`);
            return text;
        };
        switch (flag) {
            case '--input-field':
                parsed.fields.input = named();
                break;
            case '--expected-field':
                parsed.fields.expected = named();
                break;
            case '--group-field':
                parsed.fields.group = named();
                break;
            case '--max-problems':
                parsed.options.maxProblems = wholeNumber(flag, text);
                break;
            case '--min-groups':
                parsed.options.minGroups = wholeNumber(flag, text);
                break;
            case '--max-size':
                parsed.options.maxFileBytes = sizeInBytes(flag, text);
                break;
            case '--no-groups':
                parsed.options.requireGroups = false;
                break;
            case '--any-extension':
                parsed.options.requireJsonlExtension = false;
                break;
            case '--json':
                parsed.json = true;
                break;
            case '-h':
            case '--help':
                parsed.help = true;
                break;
            case '-v':
            case '--version':
                parsed.version = true;
                break;
            default: throw new UsageError(`unknown option ${flag}`);
        }
    }
    return parsed;
}
const reason = (error) => {
    const code = error.code;
    if (code === 'ENOENT')
        return 'no such file';
    if (code === 'EISDIR')
        return 'this is a folder, not a file';
    if (code === 'EACCES' || code === 'EPERM')
        return 'permission denied';
    return error instanceof Error ? error.message : String(error);
};
/** Checks each target in order. A file that cannot be read is reported and the rest are still checked. */
export async function checkTargets(targets, fields, options, stdin) {
    const reports = [];
    for (const target of targets) {
        try {
            const result = target === '-'
                ? await checkStream(stdin, { name: null, size: null }, fields, options)
                : await checkPath(target, fields, options);
            reports.push({ file: target === '-' ? '<stdin>' : target, result });
        }
        catch (error) {
            reports.push({ file: target, error: reason(error) });
        }
    }
    return reports;
}
export function exitCode(reports) {
    if (reports.some((report) => 'error' in report))
        return EXIT_USAGE;
    return reports.every((report) => 'result' in report && report.result.accepted) ? EXIT_OK : EXIT_PROBLEMS;
}
export async function main(argv, io) {
    let parsed;
    try {
        parsed = parseArgs(argv);
    }
    catch (error) {
        if (!(error instanceof UsageError))
            throw error;
        io.stderr.write(`jsonl-dataset-checker: ${error.message}\nRun jsonl-dataset-checker --help for the options.\n`);
        return EXIT_USAGE;
    }
    if (parsed.help) {
        io.stdout.write(USAGE);
        return EXIT_OK;
    }
    if (parsed.version) {
        io.stdout.write(`${packageVersion()}\n`);
        return EXIT_OK;
    }
    if (parsed.files.length === 0) {
        io.stderr.write(`jsonl-dataset-checker: no file given\n\n${USAGE}`);
        return EXIT_USAGE;
    }
    if (parsed.files.filter((file) => file === '-').length > 1) {
        io.stderr.write('jsonl-dataset-checker: standard input (-) can be given once\n');
        return EXIT_USAGE;
    }
    const targets = [];
    for (const file of parsed.files) {
        if (file === '-' || !hasGlob(file)) {
            targets.push(file);
            continue;
        }
        const matches = expandPatterns([file], io.cwd);
        // A name with [ or { in it that matches nothing as a pattern is tried as a plain file name.
        targets.push(...(matches.length > 0 ? matches : [file]));
    }
    const reports = await checkTargets([...new Set(targets)], parsed.fields, parsed.options, io.stdin);
    if (parsed.json) {
        io.stdout.write(jsonReport(packageVersion(), reports));
    }
    else {
        const color = wantsColor(io.stdout, io.env);
        io.stdout.write(reports.map((report) => formatReport(report, color)).join('\n'));
        if (reports.length > 1)
            io.stdout.write(`\n${formatTotals(reports, color)}`);
    }
    return exitCode(reports);
}
