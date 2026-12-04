// Runs the compiled tests with Node's built-in runner. The files are listed here because the way `node --test` reads
// a folder or a glob differs between Node 18, 20 and 22.
import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const folder = fileURLToPath(new URL('../.test-build/test/', import.meta.url));
const files = readdirSync(folder).filter((name) => name.endsWith('.test.js')).sort().map((name) => folder + name);
if (files.length === 0) throw new Error('no compiled tests found: run npm run build:test first');
const run = spawnSync(process.execPath, ['--test', ...files], { stdio: 'inherit', cwd: fileURLToPath(new URL('..', import.meta.url)) });
process.exit(run.status ?? 1);
