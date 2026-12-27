# A week that fits · 0.5

Run `npm run demo -- --interactive`. This example uses artificial tasks and events in Los Angeles, frozen at 9 am on Monday, March 9. Enter 45 minutes for Wednesday and select the pitch and receipts.

**You** · How did last week go?

**Review** · Ten completions, the same as the prior seven days. Four of five completions with deadlines were on time. Two of three planned tasks matched completions. The revised pitch is still open. Nine tasks account for 420 estimated minutes. One estimate is missing, so I cannot compare total minutes reliably.

**You** · Can I file receipts on Wednesday?

**Review** · The budget is 120 minutes. Six previous Wednesdays suggest 75 minutes. Meetings leave 60 minutes, split between 9–9:30 and 11:30–noon. Receipts need a full hour. Thursday 10–11 is open.

**You** · Cut Wednesday to 45 minutes and include just the pitch and receipts.

**Review** · The pitch fits Tuesday 9:30–10:15 before its deadline. Receipts fit Thursday 10–11. Monday drops from 150 to 90 minutes. The expired permit still needs attention. No dates or appointments were changed.

## Offline measurements

`npm test` passed 98 tests plus the compatibility bundle check. Coverage includes default MCP tool isolation, custom snapshots, rejection of write calls, missing history, duplicate events, DST, all-day and overlapping events, slot fragmentation, pinning, subset simulations and the generated board with a DOM test double. Browser rendering and live accounts were not verified.

`npm run bench` ran on Node 20.20.2, macOS arm64. The SDK client used the bundled server over stdio. Startup includes file loading, preprocessing, connection and tool discovery. Other figures are medians of seven trials after one warm-up. Bytes measure UTF-8 review result text.

| Synthetic tasks | Startup once | Retrospective | Plan | Revise + inspect | Bytes |
|---:|---:|---:|---:|---:|---:|
| 10 | 81.1 ms | 0.2 ms | 0.5 ms | 0.8 ms | 3,534 |
| 5,000 | 91.4 ms | 0.2 ms | 11.4 ms | 12.1 ms | 4,327 |

Calendar and history size stayed fixed. Timings exclude models and remote APIs. The two modes do different work, so compare these figures only within the offline workload.

**Capacity check** · For each of the final three synthetic weeks, fit on earlier weeks only. Compare weekday predictions with completed-task minute totals. Exclude one day missing a duration. Mean absolute error across 14 days was 10.7 minutes with weekday medians versus 30.0 for a constant 120. The fixture intentionally repeats weekday patterns. This tests the calculation and does not validate personal productivity or real-world accuracy.

**Compatibility regression** · The mock adapter selected 11 expected edits in nine labeled cases and produced zero duplicate mutations in both disconnect scenarios. Its benchmark still runs after the offline benchmark.

---

## Archived 0.4 walk-through and measurements

# From a messy Monday to an approved week

Run `npm run demo:recovery` for the scripted walk-through or `npm run demo:recovery -- --interactive` to answer the MCP form in the terminal. This illustrative chat condenses the synthetic fixture. The actual demo prints the table and journal directly.

**You** · Plan my week.

**Review** · Monday has 150 minutes against 120 available. The revised pitch has been postponed four times and has a Tuesday deadline. The permit deadline already passed on March 8. Check it manually. Portfolio has one visible open task, last updated January 3.

**You** · I have only 45 minutes Wednesday.

**Review** · Receipts and the case study move from Wednesday's proposal to Thursday. Here are the revised dates in Los Angeles time. The meeting and recurring check-in stay put.

| # | Task | Current → proposed | Minutes | Evidence |
|---|---|---|---:|---|
| 1 | Send revised pitch | Mar 4 → Mar 10 | 45 | Deadline Mar 10, four postponements |
| 2 | Proofread release notes | Mar 7 → Mar 11 | 30 | Two days overdue, Tuesday has only 15 minutes left after #1 |
| 3 | File receipts | Mar 9 → Mar 12 | 60 | Monday is 30 minutes over, Wednesday cannot fit 60 |
| 4 | Choose one case study | Unscheduled → Mar 12 | ~30 | First step in quiet Portfolio, estimated duration |

All four would use 90/120, 105/120, 30/45, 90/120 and 0/120 minutes Monday through Friday. Weekends are closed.

**You** · What if I only accept 1 and 3?

**Review** · Monday drops to 90/120. Tuesday uses 105/120, Wednesday 0/45 and Thursday 60/120. Every day fits. The permit still needs attention.

**You** · Approve 1 and 3 only.

**Review** · The client confirmed those two edits. The server recorded #1 and lost the response for #3. After restart, #3 already shows March 12. No resend. #2 and #4 remain unchanged. Actual weekday loads are 90, 105, 0, 60 and 0 minutes.

## Measurements

Baseline at `3d16d95` passed 62 tests. The revised suite passed 84, including updated contract tests replacing the retired write paths, a separate eight-tool bundle smoke check, and an SDK client exercising the bundled server. Run `npm test` and `npm run bench`.

Node 20.20.2, macOS arm64. One warm-up per path then five timed trials on a connected stdio client, including parsing. Median and observed range in milliseconds. Calls count fetch requests. Bytes count UTF-8 MCP result text before transport framing, excluding tool schemas and prompts.

| Tasks | Path | Calls | Bytes | Median ms | Range ms |
|---:|---|---:|---:|---:|---:|
| 10 | Overdue + stale | 6 | 931 | 1.7 | 1.5–2.4 |
| 10 | Week | 3 | 2,167 | 6.7 | 6.2–7.5 |
| 5,000 | Overdue + stale | 36 | 907,385 | 207.9 | 187.9–226.1 |
| 5,000 | Week | 27 | 2,851 | 162.3 | 137.4–296.7 |

**Local revisions** · Change Wednesday between 45 and 90 minutes and inspect item 1. Both calls together used zero API requests and a median 5.7 ms on 10 tasks or 22.1 ms on 5,000. These results reuse the original snapshot, so a fresh scan remains necessary to observe external edits. The demo also checks items 1 and 3 together and shows actual loads after recovery.

The comparator invokes the retained reads sequentially on this build. It measures the old workflow, not a historical binary. The large fixture adds overdue work every fourth task and old updates every other task. Bounded summaries cut result bytes by 99.69% there. The small example costs more bytes and time. The fake reads and writes a local JSON state file per request. Disk, SDK, serialization and journal costs are included. Real network latency, model quality, token usage and interactive approval time are unmeasured.

**Recommendation check** · Nine hand-labeled scenarios, 25 tasks. All eleven expected edit IDs selected, zero extra, zero missed. Precision and recall both 100% on these authored cases. This checks selection rules, without establishing ideal dates or user satisfaction. A separate test enumerates every approval subset across 64 capacity profiles.

**Failure injection** · Three selected edits, disconnect around the second mutation, restart and replay three times. Before mutation, 14 total calls, two POST attempts, one mutation, zero duplicates. The uncertain item blocked progress. After mutation, 12 total calls, three POST attempts, three mutations, zero duplicates. The last pending edit was freshly confirmed. A separate test exits the server process after saving the remote mutation and before returning HTTP success.
