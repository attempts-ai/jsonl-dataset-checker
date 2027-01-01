# Changelog

All notable changes to this project are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - Unreleased

First release.

### Added

- Library: `checkJsonl`, `checkFile`, `createFileCheck` and helpers, with no dependencies and no I/O, usable in Node and in a browser.
- Node entry point (`jsonl-dataset-checker/node`): `checkPath` and `checkStream`, which read a file in pieces.
- Command line: `jsonl-dataset-checker <file...>` with `--input-field`, `--expected-field`, `--group-field`, `--no-groups`, `--min-groups`, `--max-size`, `--any-extension`, `--max-problems` and `--json`. Exit code 0, 1 or 2.
- GitHub Action that marks each problem on its file and line and fails the job.
- pre-commit hook (`.pre-commit-hooks.yaml`) that checks the `.jsonl` files in a commit.
- Two input formats: an input with its expected output, and chat `messages`.
- Options for the rules that are specific to Attempts: the 50 MB limit, the group rules, the `.jsonl` file name and the default field names.
- A warning, with the number of rows and the first lines, when `input` or `expected` holds a bare JSON object or list instead of text. It is in the command's output, `--json` (`warnings`), the library result and the Action, and never changes the verdict or the exit code.
- README section on datasets whose answers are JSON, with a script that turns bare objects into text. The input and expected example stores its JSON answers as text.
