# Repository Guidelines

## Project Structure

Doing Agent is a TypeScript terminal app for the Brett Terpstra Doing CLI. The source lives in `src/`. `app.tsx` renders the Ink interface and handles input and approvals. `agent.ts` defines the LangChain tools, model configuration, and chat loop. `worklog.ts` validates inputs, invokes Doing, and calculates totals. `entry-editor.ts` supports renaming entries through Doing's editor interface. Tests live in `test/`.

## Development Commands

Use Node.js 22.18 or newer and have `doing` on your PATH. The adapter has been tested with Doing 2.1.88.

- `npm ci` installs the locked dependencies.
- `npm start` launches the app in an interactive terminal and loads `.env.azure` when present.
- `npm run check` type-checks source and tests without emitting files.
- `npm test` runs the Node test suite.

## Coding Style

Use two-space indentation, double quotes, semicolons, and explicit extensions in relative imports, as in `import { Doing } from "./worklog.ts"`. Use descriptive camelCase names for functions and variables and PascalCase for types and React components. Keep CLI flags and entry selection in the Doing adapter. Validate model tool arguments at the boundary, and keep approval checks on operations that require them. TypeScript strict mode is enabled.

## Testing

Name tests `*.test.ts` and describe the behavior in each `node:test` case. Script tool calls with LangChain's `FakeToolCallingModel` when the test needs a repeatable agent interaction. Use the real Doing CLI for persistence tests and assert the resulting log entries. Use disposable files for write tests. Run the full suite with `env -u DOING_CONFIG HOME="$(mktemp -d)" npm test` to isolate backups. For manual testing, point `DOING_AGENT_FILE` at a disposable log and use a temporary Doing config with a separate backup directory.

## Public Repository and Confidentiality

This repository is public. Keep secrets and confidential work information out of code, docs, fixtures, and Git history. Store API keys, tokens, and passwords in local configuration such as the ignored `.env.azure` file. Use fictional names and synthetic data. Review staged changes with `git diff --cached` before committing. Check issues, pull requests, screenshots, and logs for private work-log entries, customer details, and internal URLs before sharing.

## Commits and Pull Requests

Use a short imperative subject, following the existing commit `Add Doing Agent`. In pull requests, summarize the behavior change and list the checks you ran. Link the relevant issue when one exists. Include terminal output or a screenshot when it helps reviewers verify a visible change.
