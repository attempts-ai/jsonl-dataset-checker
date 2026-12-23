# Contributing

Bug reports and pull requests are welcome.

## Reporting a problem

Open an issue with the smallest JSONL that shows it (a line or two is usually enough), the command you ran, what you got and what you expected. Please do not paste private data: change the values and keep the shape.

## Working on the code

You need Node 18 or later.

```sh
npm ci
npm test
```

`npm test` builds `dist/`, compiles the tests and runs them with Node's built-in test runner.

- The checks are in `src/index.ts`. It has no imports and does no I/O, so it also runs in a browser. Keep it that way.
- No runtime dependencies. Development dependencies are TypeScript and the Node types only.
- Every change in behaviour needs a test. A change to a rule also needs the rules table in `README.md` updated.
- `dist/` is committed because the GitHub Action runs from it. Run `npm run build` and commit the result with your change; CI fails if it is out of date.
- The default rules follow what Attempts accepts on upload. A pull request that changes a default will be asked to add an option instead.

## Releasing (maintainers)

Update `CHANGELOG.md` and the version in `package.json`, run `npm test`, then tag `vX.Y.Z`, publish to npm and create or move the `v0` tag. The first time `v0` exists, change the README's Action example from `@main` to `@v0`, and the test in `test/action.test.ts` that pins it. After the first publish to npm, shorten the README's `npx github:attempts-ai/jsonl-dataset-checker` commands to `npx jsonl-dataset-checker`, and change the test in `test/package.test.ts` that pins them.
