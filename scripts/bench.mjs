import { harness } from "./harness.mjs";
import { fixture, instant, task } from "./fixture.mjs";
import { week } from "../dist/week.js";
import assert from "node:assert/strict";

console.log(
  process.version,
  process.platform,
  process.arch,
  "· warm MCP stdio · five trials per path",
);
for (const n of [10, 5000])
  await harness(n, async ({ call, read }) => {
    for (const names of [["get_overdue_tasks", "get_stale_tasks"], ["review_week"]]) {
      const times = [];
      let calls, bytes;
      for (let i = 0; i < 6; i++) {
        const before = read().calls.length;
        bytes = 0;
        const start = performance.now();
        for (const name of names) await call(name, {}, false, (b) => (bytes += b));
        const elapsed = performance.now() - start;
        if (i) times.push(elapsed);
        calls = read().calls.length - before;
      }
      times.sort((a, b) => a - b);
      console.log({
        tasks: n,
        path: names.join("+"),
        calls,
        bytes,
        medianMs: +times[2].toFixed(1),
        rangeMs: [times[0], times[4]].map((x) => +x.toFixed(1)),
      });
    }
    let { preview } = await call("review_week");
    const times = [];
    const before = read().calls.length;
    for (let i = 0; i < 6; i++) {
      const start = performance.now();
      const next = await call("review_week", {
        fromPreview: preview,
        capacity: [120, 120, i % 2 ? 45 : 90, 120, 120, 0, 0],
      });
      preview = next.preview;
      await call("inspect_week", { preview, items: [1] });
      if (i) times.push(performance.now() - start);
    }
    assert.equal(read().calls.length, before);
    console.log("Local revision + subset preview", {
      tasks: n,
      calls: 0,
      medianMs: +times.sort((a, b) => a - b)[2].toFixed(1),
    });
  });
const project = { id: "me", zone: "America/Los_Angeles" };
const now = new Date(instant);
const overdue = "2026-03-04";
const cases = [
  [
    [task("short", "", overdue, 30, { priority: 4 }), task("long", "", overdue, 60)],
    ["short", "long"],
    [60, 30, 0, 0, 0, 0, 0],
  ],
  [fixture().tasks, ["pitch", "copy", "receipts", "case"]],
  [
    [
      task("exact", "", null, 120, { deadline: { date: "2026-03-09" } }),
      task("late", "", null, 30, { deadline: { date: overdue } }),
    ],
    ["exact"],
  ],
  [
    [
      task("fixed", "", "2026-03-04T10:00:00Z", 10),
      task("repeat", "", null, 10, { due: { date: overdue, is_recurring: true } }),
    ],
    [],
  ],
  [
    [task("high", "", overdue, 90, { priority: 4 }), task("low", "", overdue, 90)],
    ["high"],
    [100, 0, 0, 0, 0, 0, 0],
  ],
  [[task("unknown", "", null, 10, { updated_at: null }), task("recent", "", null, 30)], []],
  [[task("big", "", overdue, 180), task("small", "", overdue, 60)], ["small"]],
  [
    [task("held", "", "2026-03-09", 100, { priority: 4 }), task("flex", "", "2026-03-09", 60)],
    ["flex"],
  ],
  [[task("deadline", "", "2026-03-13", 45, { deadline: { date: "2026-03-10" } })], ["deadline"]],
];
let tp = 0,
  fp = 0,
  fn = 0,
  count = 0;
for (const [tasks, expected, capacity] of cases) {
  const { changes } = week(tasks, [], project, { capacity }, now).report;
  count += tasks.length;
  const actual = changes.map((c) => c.taskId);
  tp += actual.filter((id) => expected.includes(id)).length;
  fp += actual.filter((id) => !expected.includes(id)).length;
  fn += expected.filter((id) => !actual.includes(id)).length;
}
console.log("Hand-labeled edit selection", {
  cases: cases.length,
  tasks: count,
  tp,
  fp,
  fn,
  precision: tp / (tp + fp),
  recall: tp / (tp + fn),
});
assert.equal(fp + fn, 0);
for (const kind of ["before", "after"])
  await harness(10, async ({ read, save, call, approve, restart }) => {
    const { preview } = await call("review_week");
    const args = { preview, items: [1, 2, 3] };
    save({ ...read(), fault: { at: 2, kind } });
    approve(1, 2, 3);
    await call("apply_changes", args, true);
    await restart();
    for (let i = 0; i < 3; i++) await call("apply_changes", args, kind === "before");
    const { calls, posts } = read();
    const duplicates = posts.length - new Set(posts.map((p) => p.task)).size;
    console.log("Disconnect " + kind + " second mutation · restart + 3 replays", {
      calls: calls.length,
      attempts: calls.filter((c) => c.startsWith("POST")).length,
      mutations: posts.length,
      duplicates,
    });
    assert.equal(duplicates, 0);
  });
