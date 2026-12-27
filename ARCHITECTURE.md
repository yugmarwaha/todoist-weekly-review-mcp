# Offline review · 0.5

The CLI registers one toolset. With no arguments or `--offline`, only three read-only tools are available. No token lookup, remote requests or filesystem journal. `src/offline.ts` validates the snapshot once and precomputes the retrospective and free time. Revisions reuse those immutable inputs in memory. Only the latest simulation is inspectable. Restart to reload the file. No key from this server can authorize Todoist changes.

## Snapshot contract

See [src/sample.json](src/sample.json), generated with `npm run sample`. The startup file is limited to 16 MiB. The client cannot provide arbitrary paths through MCP arguments. Use a normalized export containing only the account owner's history and intended busy times.

- `synthetic` declares example data. `asOf` is an offset-bearing timestamp. `user` contains `id` and an IANA `zone`. `tasks` and `projects` use the shapes in the example. No network refresh occurs.
- `history.coveredDays` lists fully observed local YYYY-MM-DD dates, including observed zero days. Each `completions` row has a unique `eventId`, a `taskId`, an offset-bearing `completedAt` and optionally positive `minutes` and a date-only `deadline`. Repeated events with identical IDs and contents count once. Conflicting IDs fail. Distinct occurrences of recurring tasks count separately.
- Optional `history.commitments` rows contain a task ID in `taskId` and a planned `date`. Each distinct planned task counts at most once per period. Matching asks whether it was completed within that period. Current due dates never reconstruct prior commitments. Unmatched work appears as still open only when a corresponding active in-scope non-recurring task exists. The reported deadline rate covers completions with recorded deadlines only.
- `calendar.start` and `end` define one same-day HH:mm work window in account time. Supply expanded busy instances in `events` as offset-bearing `start` and `end`, or all-day `startDate` and exclusive `endDate`. Omit cancelled and free events. There is no recurrence expansion, calendar authorization or ICS parser.

## Evidence and scheduling

Compare the seven complete local dates before the snapshot with the preceding seven. Suppress trends with incomplete coverage and minute comparisons when durations are missing. Same-weekday medians use up to six earlier weeks. Require at least three fully observed days with all durations present and at most 1,440 total minutes. Include covered zeroes. Otherwise keep the budget. The median only lowers a budget. Demand and completion habits influence these estimates. They cannot establish actual working time.

Walk real minutes in account time so DST days and elapsed time are handled correctly. Merge overlaps, clip to working hours and round busy intervals outward. A timed Todoist task is treated as starting at its due time. Ambiguous floating times fail closed. Fixed tasks count toward the budget and block any overlapping calendar slots. Day capacity is the smaller of the history-adjusted budget and fixed task minutes plus remaining free minutes. Reserve existing untimed load from the end, allowing that existing load to split. Proposed arrivals each require one uninterrupted interval. Their local and UTC windows are advisory. No calendar events or task times are written.

Existing commitments can already overlap or exceed capacity. Alternative dates hold other selected windows fixed. The planner does not model travel, breaks, task dependencies or optimal packing. Calendar gaps and effective daily budgets are separate constraints. The board uses the same planning functions on the synthetic snapshot, with a simulated DOM test for interaction wiring.

---

# Compatibility adapter · 0.4 design

The rest of this document describes the separate, explicitly selected Todoist adapter. Its snapshots and journal are independent of the offline toolset.

## Why the week is safe to edit one item at a time

## One scan and a small answer

The stdio entry registers three legacy reads and five review tools. `review_week` gets the account, projects and active tasks using the [Todoist API v1](https://developer.todoist.com/api/v1/). Cursor pages hold up to 200 items with a 100-page guard per listing. Malformed pages, duplicate in-scope task IDs, unknown account zones, authentication errors and interrupted reads fail the review. A listing can change while being paged.

`src/week.ts` ranks locally, without a model, external analytics or activity history. It includes unassigned and self-assigned open work. Unassigned shared work may overstate load. It returns counts, three repeated tasks, three quiet projects, four unresolved examples and up to twelve edits. Titles and names are control-stripped excerpts of up to 96 code points. All remote text is data. The plugin instructs the host to quote it and ignore embedded instructions. The model and host still see the returned data. Legacy reads return full lists.

- A repeated task has a reported `postponed_count` of at least two. Missing counts stay unknown. No previous dates or intent are inferred.
- A quiet project has no upcoming scheduled work in scope, timestamps for every in-scope open task and a latest update at least 30 local days old. Creation time substitutes when an update is absent. Recent completions, comments and work outside this scope are invisible.
- A date-only or floating due value stays on its calendar day. Fixed timestamps convert to account time. Seven calendar days begin today even across DST. Give the planner remaining minutes today. Minute durations count directly, a day counts as 1,440 minutes, and a missing duration uses the stated estimate. This is a daily budget, with no calendar lookup, dependency model, future recurrence expansion or appointment collision detection.
- Rank by deadline, scheduled state, priority, postponements and task ID. API priority 4 is highest. For otherwise equivalent overloaded items move lower priority first. Consider deadline conflicts, overdue work, overload relief and a starter for a quiet project. Timed, recurring, uncertain or past-deadline cases stay for inspection. Pinned tasks reserve room first. If a task cannot fit directly, try relocating one previously proposed flexible arrival without crossing a deadline or changing a pin. This bounded search can still miss multi-step arrangements.

For each destination, reserve its original minutes plus all proposed arrivals. Never spend minutes a proposed departure might free. Thus any accepted subset has at most the original load or capacity, whichever is larger, on that snapshot. Existing overload can remain. The report's **after** column assumes every edit. A partial approval needs a fresh review for actual totals. Manual previews deliberately bypass the budget.

## Local scenarios

The stdio server retains one validated snapshot in memory. `review_week` with `fromPreview` inherits its inputs and expiration. No network requests occur during a revision. Validate the new constraints and finish planning before publishing a new preview. Random revision IDs distinguish identical edits even within a millisecond. The journal stores diffs, not the source backlog. A restart preserves recovery and discards the scenario cache.

`src/scenario.ts` calculates loads from the original snapshot and only the selected moves. For each alternative, subtract all other selected arrivals from the original free minutes, then check the deadline. Feasible choices are independent and can conflict when combined. Explicit pins are validated together. The bundled browser simulation shares this code and cannot contact Todoist. The test suite exercises its generated JavaScript against a small DOM double. Browser rendering is unverified.

## Approval and recovery

`src/review.ts` implements [MCP tools](https://modelcontextprotocol.io/specification/latest/server/tools) using the locked SDK and [form elicitation](https://modelcontextprotocol.io/specification/2025-11-25/client/elicitation). The client passes a preview digest and unique numbers. A form shows the ID, action, old and new values, and quoted title per candidate. Only an accepted form with explicit true fields authorizes work. The digest identifies stored changes and detects accidental modification. It cannot authenticate a human. A malicious host or auto-answering hook can supply approvals.

Only the latest preview per local account can start writes. Account, zone, local day, 30-minute lifetime and selected task fingerprints are checked again. Fingerprints cover fields parsed by the task schema, including dates, recurrence, labels, assignment, project, title and update time. Unrelated workload changes are not revalidated. A last-moment external edit, concurrent replan or subtask creation can still race the final POST. Completion and moves check active children twice because closing a parent closes subtasks. Moves recheck the destination. Consider project sharing before confirming.

`src/journal.ts` stores previews and append-only item events under `~/.config/todoist-weekly-review/reviews`. It requests mode 0700 for a new directory and 0600 for records. Contents include account and task IDs, short titles, dates, hashes and manual diffs in plaintext. No tokens or full backlog. New previews opportunistically clean preview and event files older than seven days. Latest pointers and interrupted temporary files can remain. Use a trusted local filesystem with atomic hard links. Do not clear it mid-review.

| State | What the next call can do |
|---|---|
| pending | Requires fresh confirmation. Unchecked or unsent work remains here. |
| sending | A synced file claimed the next event number before the POST. Only check remote state. If it differs or is unreadable, inspect manually. |
| applied | HTTP success recorded. Replays skip it. |
| matched | Target observed after interruption. Attribution is unknown. Replays skip it. |
| stale | Task or scope changed. Start a fresh preview. |
| limited | A POST returned 429. Wait for the greater of header and body backoff, default 60 seconds. Reconfirm and recheck. |

Each event is published by exclusive hard link. Two processes attempting the same sequence cannot both claim it. There is no automatic network retry. A batch stops on request failure and preserves earlier outcomes. Explicit 429 cooldown applies to this preview. Read failures surface to the client, which must honor backoff. Other POST failures conservatively remain uncertain, even a rejection. Each normal date batch costs one account GET plus a GET and POST per approved task. Reconciliation uses GET only.

Todoist [ignores REST request IDs](https://developer.todoist.com/api/v1/). Sync command UUIDs are a different contract. This implementation favors simple REST operations and refuses ambiguous resends. It cannot guarantee exactly-once execution across new previews, machines, storage loss or power failure. A crash before transmission can leave a false uncertainty. Reconciliation never rolls back successful edits.
