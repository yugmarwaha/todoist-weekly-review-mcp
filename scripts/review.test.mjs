import { test } from "node:test";
import assert from "node:assert/strict";
import { harness } from "./harness.mjs";
import { fixture, instant, task } from "./fixture.mjs";
import { week } from "../dist/week.js";

function plan(tasks, input = {}) {
  return week(tasks, [], { id: "me", zone: "America/Los_Angeles" }, input, new Date(instant))
    .report;
}
test("calendar accounts for fixed UTC, floating, all-day, unknown recurrence and missing history", () => {
  const tasks = ["2026-03-10T01:00:00Z", "2026-03-10T01:00:00", "2026-03-09"].map((date, i) =>
    task("t" + i, "T", date, 30, { due: { date }, updated_at: null }),
  );
  const report = plan(tasks, { capacity: Array(7).fill(0) });
  assert.equal(report.days[0].before, 60);
  assert.equal(report.days[1].before, 30);
  assert.equal(report.changes.length, 0);
  assert.equal(report.stalledCount, 0);
  assert.equal(report.repeatedCount, 0);
  assert.throws(() => plan([task("bad", "T", "2026-02-30", 10)]));
  assert.throws(() => plan([tasks[0], tasks[0]]));
});
test("deadline-only work and missed deadlines, no invented history or recurrence moves", () => {
  const report = plan([
    task("d", "A", null, 30, { deadline: { date: "2026-03-09" } }),
    task("e", "B", null, 120, { deadline: { date: "2026-03-09" } }),
    task("f", "C", null, 30, { due: { date: "2026-03-05", is_recurring: true } }),
    task("g", "D", null, 30, { deadline: { date: "2026-03-08" } }),
  ]);
  assert.deepEqual(
    report.changes.map((e) => [e.taskId, e.to]),
    [["d", "2026-03-09"]],
  );
  assert.deepEqual(report.attention.map((e) => e.reason).sort(), [
    "deadline passed",
    "no room",
    "recurring",
  ]);
  assert.equal(report.changes[0].postponed, undefined);
});
test("a single recent or unknown update rules out a stalled project", () => {
  const old = task("a", "A", null, 30, { updated_at: "2025-10-04T01:00:00Z" });
  assert.equal(plan([old]).stalledCount, 1);
  for (const updated_at of [null, "2026-03-01T00:00:00Z"])
    assert.equal(plan([old, task("b", "B", null, 30, { updated_at })]).stalledCount, 0);
});
test("every subset respects destination capacity across 64 workload profiles", () => {
  for (let n = 0; n < 64; n++) {
    const capacity = Array.from({ length: 7 }, (_, i) => ((n >> i) & 1) * 90 + (i % 3) * 30);
    const { changes, days } = plan(fixture().tasks, { capacity });
    for (let mask = 0; mask < 2 ** changes.length; mask++) {
      const load = days.map((d) => d.before);
      changes.forEach((c, i) => {
        if (!(mask & (1 << i))) return;
        const dest = days.findIndex((d) => d.date === c.to);
        load[dest] += c.minutes;
        const src = days.findIndex((d) => d.date === c.from);
        if (src >= 0) load[src] -= c.minutes;
        assert.ok(!c.deadline || c.to <= c.deadline);
      });
      load.forEach((v, i) => assert.ok(v <= Math.max(days[i].before, capacity[i])));
      if (mask === 2 ** changes.length - 1)
        assert.deepEqual(
          load,
          days.map((d) => d.after),
        );
    }
  }
});
const scenario = (name, run) => test(name, () => harness(0, run));
scenario(
  "raw edits, invalid inputs, duplicate IDs and unknown previews fail closed",
  async ({ call, read }) => {
    const { preview } = await call("review_week");
    for (const args of [
      { changes: [] },
      { preview, items: [1], changes: [] },
      { preview, items: [1, 1] },
      { preview, items: [1, 9] },
      { preview: "0".repeat(64), items: [1] },
    ])
      await call("apply_changes", args, true);
    await call("review_week", { capacity: [-1] }, true);
    assert.equal(read().posts.length, 0);
  },
);
scenario(
  "MCP form required, no unchecked writes, stale capacity plan superseded",
  async ({ call, read, restart, forms }) => {
    const { preview } = await call("review_week");
    const args = { preview, items: [1] };
    await call("apply_changes", args);
    assert.equal(forms[0].item1.default, false);
    assert.match(forms[0].item1.title, /pitch.*2026-03-04 → 2026-03-10/);
    await restart(false);
    assert.match(await call("apply_changes", args, true), /form elicitation/);
    await call("review_week", { capacity: Array(7).fill(0) });
    assert.match((await call("apply_changes", args, true)).message, /superseded/);
    assert.equal(read().posts.length, 0);
  },
);
scenario(
  "stale edit skipped, unaffected checked item succeeds, replay is local",
  async ({ call, read, save, approve }) => {
    const { preview } = await call("review_week");
    const state = read();
    state.tasks[0].due.is_recurring = true;
    save(state);
    approve(1, 2);
    const args = { preview, items: [1, 2, 3] };
    const result = await call("apply_changes", args, true);
    assert.deepEqual(
      result.items.map((i) => i.status),
      ["stale", "applied", "pending", "pending"],
    );
    const before = read();
    await call("apply_changes", { preview, items: [1, 2] }, true);
    assert.deepEqual(read(), before);
    assert.deepEqual(before.posts, [{ task: "copy", due_date: "2026-03-11" }]);
  },
);
for (const kind of ["before", "after", "rate"])
  scenario("restart after " + kind + " failure", async ({ call, read, save, approve, restart }) => {
    const { preview } = await call("review_week");
    const state = read();
    state.fault = { at: 2, kind };
    save(state);
    approve(1, 2);
    const args = { preview, items: [1, 2] };
    await call("apply_changes", args, true);
    if (kind === "rate") {
      const count = read().calls.length;
      await call("apply_changes", args, true);
      assert.equal(read().calls.length, count);
      await new Promise((resolve) => setTimeout(resolve, 1100));
    }
    await restart();
    const res = await call("apply_changes", args, kind === "before");
    assert.equal(
      res.items[1].status,
      { before: "sending", after: "matched", rate: "applied" }[kind],
    );
    assert.equal(read().posts.length, kind === "before" ? 1 : 2);
  });
scenario("simultaneous replay only claims one write", async ({ call, read, approve }) => {
  const { preview } = await call("review_week");
  approve(1);
  const outcomes = await Promise.allSettled(
    [1, 2].map(() => call("apply_changes", { preview, items: [1] })),
  );
  assert.ok(outcomes.some((o) => o.status === "fulfilled"));
  assert.equal(read().posts.length, 1);
  assert.equal(read().calls.filter((x) => x.startsWith("POST")).length, 1);
});
scenario(
  "auth failure is loud and account changes block writes",
  async ({ call, read, save, approve }) => {
    const { preview } = await call("review_week");
    const state = read();
    state.user.id = "different";
    save(state);
    approve(1);
    assert.match((await call("apply_changes", { preview, items: [1] }, true)).message, /Account/);
    state.fault = "auth";
    save(state);
    assert.match(await call("review_week", {}, true), /401/);
    assert.equal(read().posts.length, 0);
  },
);
scenario(
  "manual previews pin priority, literal content, complete, labels, project ID and date",
  async ({ call, read, save, approve }) => {
    const state = read();
    state.tasks[0].labels = ["keep"];
    save(state);
    const changes = [
      { taskId: "pitch", action: "apply_label", params: { label: "waiting" } },
      { taskId: "copy", action: "set_priority", params: { priority: 4 } },
      { taskId: "receipts", action: "reword", params: { content: "File February receipts" } },
      { taskId: "attack", action: "complete" },
      { taskId: "case", action: "move_to_project", params: { projectName: "Launch" } },
      { taskId: "capacity", action: "reschedule", params: { dueDate: "2026-03-11" } },
    ];
    const { preview } = await call("preview_changes", { changes });
    const items = [1, 2, 3, 4, 5, 6];
    approve(...items);
    await call("apply_changes", { preview, items });
    await call("apply_changes", { preview, items });
    assert.deepEqual(read().posts, [
      { task: "pitch", labels: ["keep", "waiting"] },
      { task: "copy", priority: 4 },
      { task: "receipts", content: "File February receipts" },
      { task: "attack", operation: "close" },
      { task: "case", operation: "move", project_id: "work" },
      { task: "capacity", due_date: "2026-03-11" },
    ]);
  },
);
scenario(
  "manual edits cannot bypass deadlines, recurrence, assignment or parent checks",
  async ({ call, read, save, approve }) => {
    const change = { taskId: "pitch", action: "complete" };
    const { preview } = await call("preview_changes", { changes: [change] });
    const state = read();
    state.tasks[1].parent_id = "pitch";
    save(state);
    approve(1);
    await call("apply_changes", { preview, items: [1] }, true);
    for (const c of [
      change,
      { taskId: "ritual", action: "complete" },
      { taskId: "other", action: "complete" },
      ...["meeting", "ritual", "pitch"].map((taskId) => ({
        taskId,
        action: "reschedule",
        params: { dueDate: "2026-03-11" },
      })),
      { taskId: "case", action: "move_to_project", params: { projectName: "Missing" } },
      { taskId: "case", action: "reschedule", params: { dueString: "no date" } },
    ]) {
      await call("preview_changes", { changes: [c] }, true);
    }
    assert.equal(read().posts.length, 0);
  },
);
scenario(
  "expired preview cannot be revived by a process restart",
  async ({ call, read, approve, restart }) => {
    const { preview } = await call("review_week");
    await restart(true, 31 * 60000);
    approve(1);
    assert.match((await call("apply_changes", { preview, items: [1] }, true)).message, /Expired/);
    assert.equal(read().posts.length, 0);
  },
);
scenario(
  "latest journal survives lost client context and local status works during outage",
  async ({ call, read, save, approve, restart }) => {
    const { preview } = await call("review_week");
    approve(1);
    await call("apply_changes", { preview, items: [1] });
    await restart();
    assert.equal((await call("review_status")).preview, preview);
    save({ ...read(), fault: "auth" });
    const calls = read().calls.length;
    assert.equal((await call("review_status", { preview })).items[0].status, "applied");
    assert.equal(read().calls.length, calls);
  },
);

scenario(
  "hard process exit after remote mutation and before HTTP response",
  async ({ call, read, save, approve, restart }) => {
    const { preview } = await call("review_week");
    save({ ...read(), fault: { kind: "crash", at: 1 } });
    approve(1, 2);
    await assert.rejects(call("apply_changes", { preview, items: [1, 2] }), /closed/i);
    await restart();
    const result = await call("review_status");
    assert.equal(result.preview, preview);
    assert.deepEqual(
      result.items.map((i) => i.status),
      ["sending", "pending", "pending", "pending"],
    );
    const recovered = await call("apply_changes", { preview, items: [1] });
    assert.equal(recovered.items[0].status, "matched");
    assert.equal(read().calls.filter((c) => c.startsWith("POST")).length, 1);
  },
);

scenario(
  "session replans with zero API calls and projects exactly the selected subset",
  async ({ call, read }) => {
    const first = await call("review_week");
    const count = read().calls.length;
    const next = await call("review_week", {
      fromPreview: first.preview,
      capacity: [120, 120, 45, 120, 120, 0, 0],
    });
    assert.equal(next.expires, first.expires);
    assert.deepEqual(
      next.delta.map((d) => d.taskId),
      ["receipts", "case"],
    );
    const { preview } = next;
    const selection = await call("inspect_week", { preview, items: [1, 3] });
    assert.deepEqual(
      selection.days.map((d) => d.after),
      [90, 105, 0, 60, 0, 0, 0],
    );
    assert.equal(selection.overloadMinutes, 0);
    assert.deepEqual(selection.choices[0].fits, ["2026-03-10"]);
    assert.equal((await call("inspect_week", { preview, items: [] })).overloadMinutes, 30);
    for (const items of [[2, 2], [5]]) await call("inspect_week", { preview, items }, true);
    await call("apply_changes", { preview: first.preview, items: [1] }, true);
    assert.equal(read().calls.length, count);
  },
);
scenario(
  "pins take precedence, estimates and skips persist until explicitly cleared",
  async ({ call, read }) => {
    const first = await call("review_week", {
      pins: [{ taskId: "case", date: "2026-03-13" }],
      skip: ["copy"],
      estimates: [{ taskId: "case", minutes: 80 }],
    });
    const next = await call("review_week", { fromPreview: first.preview, limit: 4 });
    assert.equal(next.changes[0].to, "2026-03-13");
    assert.equal(next.changes[0].minutes, 80);
    assert.ok(!next.changes.some((c) => c.taskId === "copy"));
    const reset = await call("review_week", {
      fromPreview: next.preview,
      skip: [],
      estimates: [],
      pins: [],
    });
    assert.ok(reset.changes.some((c) => c.taskId === "copy"));
    assert.equal(reset.changes.find((c) => c.taskId === "case").minutes, 30);
    assert.equal(read().posts.length, 0);
  },
);
scenario(
  "unsafe revisions fail atomically, cannot extend previews or reuse after writes",
  async ({ call, read, approve, restart }) => {
    const { preview } = await call("review_week");
    for (const taskId of ["meeting", "ritual", "pitch", "blocked", "other", "unknown"]) {
      await call(
        "review_week",
        { fromPreview: preview, pins: [{ taskId, date: "2026-03-13" }] },
        true,
      );
    }
    for (const patch of [
      { skip: ["case", "case"] },
      { estimates: [{ taskId: "pitch", minutes: 1 }] },
      { pins: [{ taskId: "case", date: "2026-03-15" }] },
      { skip: ["case"], pins: [{ taskId: "case", date: "2026-03-13" }] },
    ])
      await call("review_week", { fromPreview: preview, ...patch }, true);
    await call("inspect_week", { preview, items: [1] });
    approve(1);
    await call("apply_changes", { preview, items: [1] });
    await call("review_week", { fromPreview: preview }, true);
    assert.equal(read().posts.length, 1);
    const fresh = await call("review_week");
    await restart();
    await call("review_week", { fromPreview: fresh.preview }, true);
    assert.equal((await call("review_status", { preview: fresh.preview })).expired, false);
  },
);
test("repack one flexible arrival to fit a longer task without moving pins or missing deadlines", () => {
  const a = task("a", "Short", "2026-03-08", 30, { priority: 4 });
  const b = task("b", "Long", "2026-03-08", 60);
  const capacity = [60, 30, 0, 0, 0, 0, 0];
  const report = plan([a, b], { capacity });
  assert.deepEqual(
    report.changes.map((c) => c.to),
    ["2026-03-10", "2026-03-09"],
  );
  assert.equal(report.changes[0].madeRoomFor, "b");
  assert.deepEqual(
    report.days.map((d) => d.after),
    capacity,
  );
  const fixed = plan([a, b], { capacity, pins: [{ taskId: "a", date: "2026-03-09" }] });
  assert.equal(fixed.changes.length, 1);
  assert.equal(fixed.attention[0].reason, "no room");
  a.deadline = { date: "2026-03-09" };
  assert.deepEqual(
    plan([a, b], { capacity }).changes.map((c) => c.taskId),
    ["a"],
  );
});
