import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

/** The project folder. Compiled tests live in .test-build/test/, two levels down. */
export const root = fileURLToPath(new URL('../../', import.meta.url));
export const bin = join(root, 'bin', 'jsonl-dataset-checker.js');
export const actionEntry = join(root, 'dist', 'action.js');

export function tempDir(t: { after(fn: () => void): void }): string {
  const dir = mkdtempSync(join(tmpdir(), 'jsonl-checker-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

export type Run = { code: number | null; stdout: string; stderr: string };

export function runNode(args: string[], options: { cwd?: string; env?: Record<string, string>; input?: string | Uint8Array } = {}): Run {
  // A clean environment: nothing from the machine running the tests (CI variables, NO_COLOR) leaks in.
  const env = { PATH: process.env.PATH ?? '', ...options.env };
  const run = spawnSync(process.execPath, args, { cwd: options.cwd ?? root, env, input: options.input, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (run.error) throw run.error;
  return { code: run.status, stdout: run.stdout, stderr: run.stderr };
}

export const cli = (args: string[], options: Parameters<typeof runNode>[1] = {}): Run => runNode([bin, ...args], options);

export const jsonl = (...rows: unknown[]) => rows.map((row) => (typeof row === 'string' ? row : JSON.stringify(row))).join('\n');
export const pair = (id: unknown, over: Record<string, unknown> = {}) => ({ document_id: id, input: 'Question', expected: 'Answer', ...over });
