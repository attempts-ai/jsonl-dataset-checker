# jsonl-dataset-checker

A fine-tuning dataset checker from Attempts (attempts.ai), a managed fine-tuning service. It checks a dataset in JSONL before you train on it, lists every problem with the line, the row and a way to fix it, and exits with a non-zero code so it can gate a pull request.

It is a command-line tool, a pre-commit hook, a GitHub Action and a small library. It has no dependencies, reads files locally and makes no network requests.

```sh
npx github:attempts-ai/jsonl-dataset-checker data.jsonl
```

Keep the `github:attempts-ai/` part: the package is not on the npm registry, so `npx` runs it straight from this repository, and the bare package name gives a 404 error.

## What it checks

A dataset is a UTF-8 text file with one JSON object per line. Each row is in one of two formats, decided row by row:

- **Input and expected output**: `{"input": "...", "expected": "..."}`. The field names can be changed.
- **Chat messages**: `{"messages": [{"role": "user", "content": "..."}, {"role": "assistant", "content": "..."}]}`, optionally with `tools`.

| Applies to | Rule | Detail |
| --- | --- | --- |
| File | The name ends in `.jsonl` | Upper or lower case. Turn off with `--any-extension`. |
| File | UTF-8 encoding | A file in another encoding is reported once and its rows are not judged. A byte order mark at the start makes line 1 invalid; the fix says so. |
| File | Not empty, and up to 50 MB | A larger file is refused without being read. A file with only blank lines is empty. Change the limit with `--max-size`. |
| File | Blank lines are ignored | They are skipped and do not count as rows. A problem is reported with both its line in the file and its row number. |
| Every row | Each line is one JSON object | A complete `{...}` on a single line. An array, a bare value, a header or comment line, single quotes, a trailing comma, or an object spread over several lines is reported. |
| Every row | A group key | By default the field `document_id`. It must not be missing, null or blank. Values are compared as text, so `1` and `"1"` are the same group. Turn off with `--no-groups`. |
| File | At least 3 distinct group values | So the data can be split by group into training, validation and test. Change with `--min-groups`, or turn off with `--no-groups`. |
| Input and expected rows | `input` and `expected` are not empty | Each is text, a JSON object or a list. Text that is only spaces is empty. A number, `true`, `false` or `null` on its own is reported. A bare object or list passes with a warning: see [When the answer is JSON](#when-the-answer-is-json). |
| Chat rows | `messages` is a non-empty list | A row with a `messages` field is a chat row; `input` and `expected` are not read for it. |
| Chat rows | Roles are `system`, `user`, `assistant` or `tool` | Every message is an object with one of these four roles, in lower case. |
| Chat rows | The last message is from the assistant | It needs non-empty `content`, or a `tool_calls` list. That message is what the model learns to produce. |
| Chat rows | `tools`, if present, is a list of objects | Leave the field out when a row has no tools. |

These are **Attempts' rules by default**: the limits and field names are the ones Attempts applies when a dataset is uploaded. Each one that is specific to Attempts is an option, so the tool is useful wherever you train:

| Attempts default | Option (command line) | Option (library) |
| --- | --- | --- |
| Fields `input`, `expected`, `document_id` | `--input-field`, `--expected-field`, `--group-field` | second argument: `{ input, expected, group }` |
| A group key on every row, 3 distinct groups | `--no-groups`, `--min-groups <n>` | `requireGroups`, `minGroups` |
| 50 MB per file | `--max-size <size>` | `maxFileBytes` |
| File name ends in `.jsonl` | `--any-extension` | `requireJsonlExtension` |

### What it does not check

- Whether the examples are any good. A file can pass every rule and still teach the wrong thing.
- Token counts, context length or cost.
- The order of roles inside a chat, the content of messages before the last one, or whether `tools` and `tool_calls` follow a function schema.
- Duplicate rows, or the same example under two group values.
- Whether a particular base model or training service accepts the file. Their own validation has the last word.

## Quick start

### Command line

Nothing to install; this needs Node 18 or later:

```sh
npx github:attempts-ai/jsonl-dataset-checker data.jsonl
npx github:attempts-ai/jsonl-dataset-checker 'data/**/*.jsonl'
npx github:attempts-ai/jsonl-dataset-checker train.jsonl --input-field prompt --expected-field completion --no-groups
cat data.jsonl | npx github:attempts-ai/jsonl-dataset-checker -
```

Working in Python? The same command works there too: `npx github:attempts-ai/jsonl-dataset-checker data.jsonl` runs without installing anything into your project or your virtual environment. There is no Python package.

To add it to a project: `npm install --save-dev github:attempts-ai/jsonl-dataset-checker`.

```
Usage: jsonl-dataset-checker [options] <file...>

  --input-field <name>      Field holding the input.           Default: input
  --expected-field <name>   Field holding the expected output. Default: expected
  --group-field <name>      Field that groups related rows.    Default: document_id
  --no-groups               Skip the group rules.
  --min-groups <n>          Distinct group values needed.      Default: 3
  --max-size <size>         Largest file accepted, such as 200MB or 1GB. Default: 50MB
  --any-extension           Accept file names that do not end in .jsonl.
  --max-problems <n>        Problems listed per file; all are counted. Default: 50
  --json                    Print the results as JSON.
  -h, --help                Show the help.
  -v, --version             Show the version.
```

| Exit code | Meaning |
| --- | --- |
| 0 | Every file passes. |
| 1 | At least one file has problems. |
| 2 | The command could not run: bad arguments, or a file that cannot be read. |

A warning does not change the exit code. There is one: `input` or `expected` holds a bare JSON object or list instead of text.

Colour is used only when the output is a terminal, and never when `NO_COLOR` is set. Files are read in pieces, so a large file is not held in memory as one string.

### pre-commit

To check datasets before they are committed, add this to `.pre-commit-config.yaml` ([pre-commit](https://pre-commit.com/) itself has to be installed):

```yaml
repos:
  - repo: https://github.com/attempts-ai/jsonl-dataset-checker
    rev: 0689a154e4150ca013b52ff9ca2b3e631a17f5b9
    hooks:
      - id: jsonl-dataset-checker
        args: [--no-groups]
```

Then run `pre-commit install` once. A commit with a broken row is stopped, and the problem is listed with its line and a fix. `pre-commit run jsonl-dataset-checker --all-files` checks the datasets already in the repository.

- The `check-json` hook from `pre-commit-hooks` does not cover these files: it runs on files pre-commit recognises as JSON, and `.jsonl` is not one of them (tested with pre-commit 4.7.0 and pre-commit-hooks v6.0.0).
- `args` takes the command line options above. `--no-groups` skips the group key that Attempts asks for; remove it if you train there. For other field names use, for example, `args: [--no-groups, --input-field, prompt, --expected-field, completion]`.
- Every `.jsonl` file in the commit is checked. If some are not training data, such as logs, limit the hook with `files: ^data/.*\.jsonl$`.
- pre-commit hides the output of a hook that passes, so a warning shows only with `verbose: true` under the hook.
- `rev` is a full commit SHA because no version has been tagged yet.

### GitHub Actions

```yaml
name: Datasets
on:
  pull_request:
    paths:
      - 'data/**/*.jsonl'
permissions:
  contents: read
jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - uses: attempts-ai/jsonl-dataset-checker@main
        with:
          files: |
            data/**/*.jsonl
            !data/drafts/**
          group-field: document_id
```

No version has been tagged yet, so the example uses `@main`. To keep the check from changing under you, replace `main` with a full commit SHA from this repository, as GitHub's security hardening guide recommends for third-party actions.

Each problem is marked on its file and line in the pull request, and the job fails. GitHub shows at most 10 error annotations per step; the job log lists the rest. A warning is marked on the first row it applies to and does not fail the job.

| Input | Default | Meaning |
| --- | --- | --- |
| `files` | (required) | One path or glob per line. A line starting with `!` removes matches. |
| `input-field`, `expected-field`, `group-field` | `input`, `expected`, `document_id` | Field names. |
| `groups` | `true` | `false` skips the group rules. |
| `min-groups` | `3` | Distinct group values each file needs. |
| `max-size-mb` | `50` | Largest file accepted, in megabytes. |
| `any-extension` | `false` | `true` accepts names that do not end in `.jsonl`. |
| `max-problems` | `50` | Problems listed per file in the log. |
| `max-annotations` | `10` | Problems marked on the pull request. |

Outputs: `files-checked`, `files-failed`, `problems`. The job needs Node 18 or later on the runner, which GitHub-hosted runners have. The step fails with exit code 2 when no file matches.

Without the Action, one line does the same check with plain log output:

```yaml
      - run: npx --yes github:attempts-ai/jsonl-dataset-checker 'data/**/*.jsonl'
```

### Library

```js
import { checkJsonl } from 'jsonl-dataset-checker';

const text = [
  '{"ticket": "t1", "prompt": "Where is my order?", "completion": "It ships today."}',
  '{"ticket": "t2", "prompt": "Can I return it?", "completion": ""}',
].join('\n');

const result = checkJsonl(text, { input: 'prompt', expected: 'completion', group: 'ticket' }, { minGroups: 2 });

console.log(result.accepted); // false
console.log(result.rows, result.groups, result.format); // 2 2 input-expected
console.log(result.problems[0].line, result.problems[0].message); // 2 missing or empty 'completion'
```

`checkJsonl` and the other exports of the main entry point have no imports and do no I/O, so they also run in a browser. Reading from disk is a separate entry point:

```js
import { checkPath } from 'jsonl-dataset-checker/node';

const result = await checkPath('examples/chat.jsonl');
console.log(result.accepted, result.rows); // true 4
```

| Export | What it does |
| --- | --- |
| `checkJsonl(text, fields?, options?)` | Checks JSONL text. |
| `checkFile(name, size, read, fields?, options?)` | Checks a file held in memory: name, size, encoding, then rows. `read` is not called for an empty or oversized file. |
| `createFileCheck({ name, size }, fields?, options?)` | The same check fed piece by piece with `push(bytes)` and finished with `end()`. |
| `checkPath(path, fields?, options?)` (from `/node`) | Checks a file on disk, read in pieces. |
| `checkStream(stream, { name, size }, fields?, options?)` (from `/node`) | Checks any stream of bytes. |

Options: `maxProblems` (50), `requireGroups` (true), `minGroups` (3), `maxFileBytes` (50 MB), `requireJsonlExtension` (true).

A result looks like this:

```ts
type CheckResult = {
  accepted: boolean;       // true when there are no problems
  rows: number;            // non-blank lines
  format: 'input-expected' | 'chat' | 'mixed' | 'none';
  groups: number;          // distinct group values
  problemCount: number;    // every problem, including those not kept
  truncated: boolean;      // true when problemCount is more than problems.length
  problems: {
    row: number | null;    // position among non-blank lines; null for the whole file
    line: number | null;   // line in the file; null for the whole file
    message: string;
    fix: string;
  }[];
  warnings: {              // rows that pass but would teach the wrong thing
    code: 'json-not-text';
    rows: number;          // how many
    lines: number[];       // the first 5
    message: string;
    fix: string;
  }[];
};
```

## Sample output

[`examples/broken.jsonl`](examples/broken.jsonl) has one mistake of each common kind. The first four of its problems:

```console
$ npx github:attempts-ai/jsonl-dataset-checker examples/broken.jsonl --max-problems 4
FAIL  examples/broken.jsonl
      9 rows, 2 groups, format: both formats in one file, 11 problems

  examples/broken.jsonl:2  row 2  Invalid JSON
      JSON needs double quotes around field names and text. Replace the single quotes.

  examples/broken.jsonl:4  row 3  Invalid JSON
      Check this line for a missing quote, comma or bracket, a trailing comma, or a line break inside a text value (write it as \n).

  examples/broken.jsonl:5  row 4  missing or empty 'input'
      Fill in 'input' with text, a JSON object or a list. Numbers, true, false and null are not accepted on their own. This row has the fields: document_id, prompt, completion.

  examples/broken.jsonl:5  row 4  missing or empty 'expected'
      Fill in 'expected' with text, a JSON object or a list. Numbers, true, false and null are not accepted on their own. This row has the fields: document_id, prompt, completion.

  … and 7 more problems. Raise --max-problems to list them.
```

The location is `file:line`, which most editors and terminals can open. `row` differs from the line when the file has blank lines. With `--json` the same information comes as one JSON document:

```sh
npx github:attempts-ai/jsonl-dataset-checker examples/broken.jsonl --json
```

## How the rules map to common dataset formats

| Your rows look like | Run |
| --- | --- |
| Chat `messages` with `role` and `content`, as used by chat fine-tuning APIs and by chat templates in open-source trainers | `--no-groups` |
| The same, with a field that says which rows belong together | `--group-field <that field>` |
| `prompt` and `completion` | `--input-field prompt --expected-field completion --no-groups` |
| `instruction`, `input` and `output` (the Alpaca layout) | `--input-field instruction --expected-field output --no-groups`. The Alpaca `input` field is optional context and is not read. |
| `question` and `answer`, `text` and `label`, or any other pair | `--input-field <first> --expected-field <second> --no-groups` |
| A single `text` field | `--input-field text --expected-field text --no-groups` checks that every row has non-empty text. |
| `conversations` with `from` and `value` (the ShareGPT layout) | Not supported. Convert to `messages` with `role` and `content` first. |
| A JSON array in a `.json` file | Not supported. Write each item on its own line; the checker tells you when it sees an array. |

### When the answer is JSON

If the model should reply in JSON, store that JSON as text:

```json
{"input": "Invoice 0092, total 310.50 USD, no PO number.", "expected": "{\"total\": 310.5, \"po_number\": null}"}
```

A bare object, `"expected": {"total": 310.5, "po_number": null}`, passes this checker with a warning, because Attempts accepts it on upload. It is still a mistake to train on it. A model learns text, so something has to turn the object into text first, and Python's `str()` writes `{'total': 310.5, 'po_number': None}`. That is not valid JSON, and the model learns to copy it. This applies when you train on Attempts too; other trainers may do the same, or refuse the row.

This script writes a copy of `data.jsonl` with every bare object or list in `expected` turned into JSON text. Other rows keep their values:

```python
import json

field = "expected"
with open("data.jsonl", encoding="utf-8") as source, open("data-text.jsonl", "w", encoding="utf-8") as target:
    for line in source:
        if not line.strip():
            continue
        row = json.loads(line)
        if isinstance(row.get(field), (dict, list)):
            row[field] = json.dumps(row[field], ensure_ascii=False)
        target.write(json.dumps(row) + "\n")
```

Do the same for `input` if it holds objects. In chat rows, write the assistant's `content` as text in the same way. [`examples/input-expected.jsonl`](examples/input-expected.jsonl) has three rows with JSON answers.

### Notes on chat rows and groups

Notes for chat data:

- Only the roles `system`, `user`, `assistant` and `tool` are accepted. A `developer` or `function` role is reported.
- The last message must be the assistant's. A conversation that ends on a user or tool message is reported, because there is nothing for the model to learn to produce.
- Message `content` may be text or a list of content parts.

On the group key: rows that come from the same document, conversation or customer are often close to each other. If such rows land on both sides of a train and validation split, the validation score can look better than it should. A group key lets the split be made by group. If you split by row, or do not split at all, use `--no-groups`.

## How this differs from a JSON linter

A JSON linter tells you whether text is valid JSON. That is the first of this tool's row rules, and a dataset can pass it and still be unusable for training:

- A linter reads one JSON value per file. A JSONL file is many values, so a plain linter either rejects the whole file or needs a line-by-line mode.
- A pretty-printed JSON array is valid JSON and is not a dataset. This tool reports it and says how to convert it.
- `{"input": "", "expected": null}` is valid JSON. So is a chat that ends with a user message, a `role` of `"Assistant"`, or a row with `prompt` where `input` was expected. A linter accepts all of them; this tool reports each one with the row and a fix.
- A linter does not look at the file as a whole: whether it is UTF-8, has a byte order mark, is under a size limit, or has enough groups to split.

It is also not a JSON Schema validator. The rules are fixed and specific to fine-tuning data, and there is nothing to configure beyond the options above.

Two details that can surprise:

- JSON is read strictly. `NaN` and `Infinity` are reported as invalid JSON, although some JSON writers produce them.
- Lines end at a line feed, a carriage return or the two together, and also at the Unicode line and paragraph separators (U+2028, U+2029), the next-line character (U+0085), vertical tab, form feed and the control characters U+001C to U+001E, even inside a string. This is how Python's `str.splitlines()` splits text, which is what Attempts uses on upload. Inside a string, write these characters as JSON escapes.

## Made by Attempts

This checker comes from [Attempts](https://attempts.ai/), a managed fine-tuning service, where the same rules run when a dataset is uploaded. There is a [browser version](https://attempts.ai/tools/jsonl-dataset-checker/) that checks pasted text or a chosen file on your device, without uploading it.

Attempts trains open-weight language models on your own data, scores them on examples held back from training, and serves them on dedicated GPUs through an authenticated API.

## Contributing and licence

See [CONTRIBUTING.md](CONTRIBUTING.md) and [CHANGELOG.md](CHANGELOG.md). Released under the [MIT licence](LICENSE).
