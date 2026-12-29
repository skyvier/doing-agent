# Doing Agent

A local terminal chat for your Brett Terpstra Doing work log. The top pane shows
`doing today` and today's completed and in-progress hours. The log refreshes
after edits and every 30 seconds.

## Run

Install Node.js 22.18 or newer and have `doing` on your PATH. The adapter has
been tested with Doing 2.1.88.

On Apple Silicon Macs and 64-bit ARM or x86 Linux, run `nix develop` to get
Node.js 22, Doing, Git, Gitleaks, and actionlint before running the npm commands
below.

```sh
npm ci
npm start
```

Save your Azure settings in `.env.azure` at the project root. `npm start`
loads it automatically when present, and variables already set in your shell
take precedence. The file is ignored by Git.

```dotenv
AZURE_OPENAI_ENDPOINT=https://YOUR-RESOURCE.openai.azure.com
AZURE_OPENAI_DEPLOYMENT=YOUR-DEPLOYMENT-NAME
AZURE_OPENAI_API_KEY=YOUR-API-KEY
```

Use an endpoint ending in `/openai/v1` for deployments that use the Responses
API. For a resource endpoint without that suffix, set `AZURE_OPENAI_API_VERSION`
if your deployment needs a version other than `2024-10-21`. The deployment must
support tool calling. The work log remains viewable
without Azure settings. Chat prompts and records retrieved by agent tools are
sent to your configured Azure deployment. Chat history stays in memory.

Use Page Up and Page Down to scroll the log, and hold Shift to scroll chat.
When a change is awaiting approval, Page Up and Page Down scroll the proposal.
Press Y to apply or N to decline.

Try “I started drafting the garden plan at 8 am”, “I'm switching from the
garden plan to organizing photos now”, or “Correct the photo entry to end at
10:05”. Other operations include searching past days, recording completed
intervals, renaming or moving entries, editing notes and tags, cancelling,
reopening, deleting, and undoing or redoing the last revision.

The model gets named work-log tools. Deletions, note replacement, cancelling,
reopening, undo/redo, and batches require a separate keypress. A batch stops on
the first failed edit and reports how many changes it applied. If the CLI
cannot uniquely select an entry, the agent refuses the edit. The single-step
switch applies when the task being finished is the latest entry in its section.

Completed hours sum timed entries through the current time, including the
portion of an overnight interval that falls today. In-progress hours include
open entries started today. Overlapping entries each contribute their time.

## Test

```sh
npm run lint
npm run check
npm test
```

Tests use automatically cleaned temporary Doing logs. To try the app manually
on a separate log, run `DOING_AGENT_FILE=/absolute/path/to/test-log.md npm start`.
