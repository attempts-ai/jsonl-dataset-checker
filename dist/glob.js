// A small glob for the command line and the GitHub Action, so neither needs a dependency.
// Supported: * ? [abc] {a,b} and ** for any depth. A pattern that starts with ! removes matches.
// Folders named .git and node_modules are never searched, and * does not match a dot at the start of a name.
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
const SKIPPED = new Set(['.git', 'node_modules']);
export const hasGlob = (pattern) => /[*?[\]{}]/.test(pattern);
/** {a,b} alternatives written out, innermost first. */
function braces(pattern) {
    const match = /\{([^{}]*)\}/.exec(pattern);
    if (!match)
        return [pattern];
    const [whole, body] = match;
    const before = pattern.slice(0, match.index);
    const after = pattern.slice(match.index + whole.length);
    return body.split(',').flatMap((part) => braces(before + part + after));
}
function toRegExp(pattern) {
    let source = '';
    for (let i = 0; i < pattern.length; i += 1) {
        const char = pattern[i];
        if (char === '*') {
            if (pattern[i + 1] === '*') {
                const atSegmentStart = i === 0 || pattern[i - 1] === '/';
                if (atSegmentStart && pattern[i + 2] === '/') {
                    source += '(?:(?!\\.)[^/]+/)*';
                    i += 2;
                }
                else {
                    source += '.*';
                    i += 1;
                }
            }
            else {
                const atSegmentStart = i === 0 || pattern[i - 1] === '/';
                source += atSegmentStart ? '(?!\\.)[^/]*' : '[^/]*';
            }
        }
        else if (char === '?') {
            source += '[^/]';
        }
        else if (char === '[') {
            const close = pattern.indexOf(']', i + 2);
            if (close === -1) {
                source += '\\[';
                continue;
            }
            let body = pattern.slice(i + 1, close).replace(/\\/g, '\\\\');
            if (body.startsWith('!'))
                body = `^${body.slice(1)}`;
            source += `[${body}]`;
            i = close;
        }
        else {
            source += char.replace(/[.+^${}()|\\\]]/g, '\\$&');
        }
    }
    return new RegExp(`^${source}$`);
}
const normal = (pattern) => pattern.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+/g, '/');
function walk(root, relative, depth, visit) {
    let entries;
    try {
        entries = readdirSync(join(root, relative), { withFileTypes: true });
    }
    catch {
        return;
    }
    for (const entry of entries) {
        const path = relative ? `${relative}/${entry.name}` : entry.name;
        let isDirectory = entry.isDirectory();
        let isFile = entry.isFile();
        if (entry.isSymbolicLink()) {
            try {
                const target = statSync(join(root, path));
                isFile = target.isFile();
                // A linked folder is not followed: it could loop.
                isDirectory = false;
            }
            catch {
                continue;
            }
        }
        if (isFile)
            visit(path);
        else if (isDirectory && depth > 1 && !SKIPPED.has(entry.name))
            walk(root, path, depth - 1, visit);
    }
}
/**
 * The files under `cwd` that match the patterns, sorted, each once, with forward slashes. A pattern without glob
 * characters is returned as written, whether or not the file exists, so a mistyped name is reported by the caller.
 */
export function expandPatterns(patterns, cwd) {
    const include = [];
    const exclude = [];
    const literal = [];
    for (const raw of patterns) {
        if (raw.startsWith('!'))
            exclude.push(...braces(normal(raw.slice(1))).map(toRegExp));
        else if (hasGlob(raw))
            include.push(...braces(normal(raw)));
        else
            literal.push(raw);
    }
    const found = new Set();
    for (const pattern of include) {
        const absolute = pattern.startsWith('/');
        const segments = pattern.split('/').filter(Boolean);
        const firstGlob = segments.findIndex(hasGlob);
        if (firstGlob === -1) {
            // {a,b} written out to plain names: keep the ones that exist.
            try {
                if (statSync(absolute ? pattern : join(cwd, pattern)).isFile())
                    found.add(pattern);
            }
            catch { /* no such file */ }
            continue;
        }
        const base = segments.slice(0, firstGlob).join('/');
        const rest = segments.slice(firstGlob).join('/');
        const root = absolute ? `/${base}` : join(cwd, base);
        const matcher = toRegExp(rest);
        const depth = rest.includes('**') ? Infinity : segments.length - firstGlob;
        walk(root, '', depth, (path) => {
            if (!matcher.test(path))
                return;
            found.add(absolute ? `/${base ? `${base}/` : ''}${path}` : base ? `${base}/${path}` : path);
        });
    }
    const kept = [...found].filter((path) => !exclude.some((pattern) => pattern.test(path))).sort();
    const literals = literal.filter((path) => !exclude.some((pattern) => pattern.test(normal(path))));
    return [...new Set([...literals, ...kept])];
}
