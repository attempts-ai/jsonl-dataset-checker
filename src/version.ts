import { readFileSync } from 'node:fs';

/** The version in package.json, read at run time so it cannot drift from the published package. */
export function packageVersion(): string {
  const text = readFileSync(new URL('../package.json', import.meta.url), 'utf8');
  return String((JSON.parse(text) as { version?: unknown }).version ?? '');
}
