---
title: JSONL Fine-Tuning Dataset Checker
emoji: ✅
colorFrom: indigo
colorTo: green
sdk: static
pinned: false
license: mit
short_description: Check a JSONL fine-tuning dataset before you train
tags:
  - fine-tuning
  - jsonl
  - dataset
  - data-validation
  - sft
  - chat-template
---

# JSONL fine-tuning dataset checker

Check a fine-tuning dataset in JSONL before you train on it. Drop in a file, paste rows, or give the path of a JSONL file in a Hugging Face dataset repo. Every problem is listed with its row, its line and how to fix it.

**Your file never leaves your browser.** The checks run locally in JavaScript; nothing is uploaded.

## What it checks

- Every line is one JSON object (catches arrays, trailing commas, single quotes, objects spread over several lines, comment lines, a byte order mark).
- UTF-8 encoding, and the file is not empty.
- **Chat rows** (`{"messages": [...]}`): `messages` is a non-empty list, every role is `system`, `user`, `assistant` or `tool`, and the last message is from the assistant with non-empty `content` or `tool_calls`. `tools`, if present, is a list of objects.
- **Input and expected rows** (`{"input": "...", "expected": "..."}`, or any field names you choose, such as `prompt` and `completion`): both fields are present and not empty.
- Optionally, a group key on every row and at least 3 distinct groups, so the data can be split into training, validation and test sets without leakage.

It does not judge whether the examples are good, count tokens, or guarantee that a particular trainer accepts the file.

## Presets

- **General chat / prompt–completion**: the format checks only, for files headed to TRL, Axolotl, Unsloth, OpenAI-style trainers and most managed services.
- **Attempts upload rules**: the exact rules [Attempts](https://attempts.ai/?utm_source=huggingface&utm_medium=space&utm_campaign=jsonl-checker) applies when you upload a dataset, including the group key.

## Same checks elsewhere

The checker is open source (MIT): [github.com/attempts-ai/jsonl-dataset-checker](https://github.com/attempts-ai/jsonl-dataset-checker). It also runs as a command-line tool (`npx github:attempts-ai/jsonl-dataset-checker data.jsonl`) and as a GitHub Action that fails a pull request when a dataset breaks.

Made by [Attempts](https://attempts.ai/?utm_source=huggingface&utm_medium=space&utm_campaign=jsonl-checker), managed fine-tuning: upload a dataset that passes, train a custom model on an open base model, and deploy it.
