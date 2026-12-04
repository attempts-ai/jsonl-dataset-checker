#!/usr/bin/env node
import { main } from '../dist/cli.js';

// Piping into `head` closes the pipe early; that is not an error worth a stack trace.
process.stdout.on('error', (error) => {
  if (error.code === 'EPIPE') process.exit(process.exitCode ?? 0);
  throw error;
});

main(process.argv.slice(2), {
  stdout: process.stdout,
  stderr: process.stderr,
  stdin: process.stdin,
  env: process.env,
  cwd: process.cwd(),
}).then(
  (code) => { process.exitCode = code; },
  (error) => {
    process.stderr.write(`jsonl-dataset-checker: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 2;
  },
);
