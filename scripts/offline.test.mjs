import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { offlineClient } from "./offline-client.mjs";
import { offline } from "../dist/offline.js";
import { availability, fixedSlot, subtract, total, pack } from "../dist/calendar.js";
import { analyze, shift } from "../dist/history.js";
import { task } from "./fixture.mjs";
const sample = JSON.parse(readFileSync("src/sample.json", "utf8"));
const monday = "2026-03-09";
const zone = sample.user.zone;
const app = offline(sample);

test("retrospective counts commitments and deadline outcomes separately from duration coverage", () => {
  const { last, previous, change } = app.retro;
  assert.deepEqual(
    [last.start, last.end, previous.start, previous.end],
    ["2026-03-02", "2026-03-08", "2026-02-23", "2026-03-01"],
  );
  assert.deepEqual(
    [last.completions, last.estimatedMinutes, last.missingDurations, last.onTime, last.deadlines],
    [10, 420, 1, 4, 5],
  );
  assert.deepEqual(last.commitments, { tasks: 3, completedInPeriod: 2, unmatched: 1 });
  assert.deepEqual(change, { completions: 0, estimatedMinutes: null });
});
test("event identity handles recurring completions and duplicates, rejects conflicting copies", () => {
  const e = {
    eventId: "a",
    taskId: "r",
    completedAt: "2026-03-09T06:59:59Z",
    minutes: 10,
    deadline: "2026-03-08",
  };
  const events = [
    e,
    e,
    { ...e, eventId: "b" },
    { ...e, eventId: "c", completedAt: "2026-03-09T07:00:00Z" },
  ];
  const retro = analyze(
    { coveredDays: [], completions: events, commitments: [{ taskId: "r", date: "2026-03-08" }] },
    monday,
    zone,
  );
  assert.equal(retro.duplicatesIgnored, 1);
  assert.equal(retro.last.completions, 2);
  assert.equal(retro.last.onTime, 2);
  assert.equal(retro.last.commitments.unmatched, null);
  assert.equal(retro.change, null);
  assert.throws(
    () => analyze({ coveredDays: [], completions: [e, { ...e, minutes: 40 }] }, monday, zone),
    /Conflicting/,
  );
});
test("median uses observed zeroes, rejects missing durations, resists outliers and excludes future data", () => {
  const coveredDays = Array.from({ length: 6 }, (_, i) => shift(monday, -7 * i));
  const completions = [900, 30, undefined, 90, 1300].map((minutes, i) => ({
    eventId: String(i),
    taskId: "x",
    completedAt: coveredDays[i] + "T17:00:00Z",
    minutes,
  }));
  const report = analyze({ coveredDays, completions }, monday, zone);
  assert.deepEqual(report.suggestions[0], {
    date: monday,
    medianMinutes: 60,
    samples: 4,
    excluded: 2,
  });
  assert.equal(report.suggestions[1].medianMinutes, null);
});
test("sparse or disabled history keeps explicit budgets, learned capacity never raises one", () => {
  assert.equal(
    offline({ ...sample, history: { coveredDays: [], completions: [] } }).plan().report.days[1]
      .capacity,
    120,
  );
  assert.equal(app.plan({ personalized: false }).report.days[1].capacity, 120);
  assert.equal(app.plan({ capacity: [120, 15, 45, 50, 45, 0, 0] }).report.days[1].capacity, 15);
  assert.equal(app.plan().evidence[4].samples, 5);
});
test("overlapping events merge, intervals clip at now and all-day end is exclusive", () => {
  const d = availability(
    {
      start: "09:00",
      end: "12:00",
      events: [
        { start: "2026-03-09T15:00:00Z", end: "2026-03-09T17:15:01Z" },
        { startDate: "2026-03-10", endDate: "2026-03-11" },
      ],
    },
    zone,
    new Date("2026-03-09T16:30:30Z"),
  );
  assert.equal(d[0].workMinutes, 149);
  assert.equal(total(d[0].slots), 104);
  assert.equal(total(d[1].slots), 0);
  assert.equal(total(d[2].slots), 180);
  assert.equal(app.plan().evidence[2].busy, 120);
});
test("real DST hours and ambiguous floating times", () => {
  const calendar = { start: "00:00", end: "04:00", events: [] };
  for (const [date, expected] of [
    ["2026-03-08", 180],
    ["2026-11-01", 300],
  ]) {
    const d = availability(
      calendar,
      zone,
      new Date(date + (expected === 180 ? "T08:00:00Z" : "T07:00:00Z")),
    );
    assert.equal(d[0].workMinutes, expected);
  }
  assert.throws(() => fixedSlot("2026-03-08T02:15:00", 10, zone), /Ambiguous/);
  assert.throws(() => fixedSlot("2026-11-01T01:15:00", 10, zone), /Ambiguous/);
  assert.deepEqual(
    fixedSlot("2026-03-09T09:00:00", 30, zone),
    fixedSlot("2026-03-09T16:00:00Z", 30, zone),
  );
});
test("timed Todoist work overlapping busy time blocks only its union, even across midnight", () => {
  const calendar = {
    start: "09:00",
    end: "12:00",
    events: [{ start: "2026-03-09T09:15:00-07:00", end: "2026-03-09T10:00:00-07:00" }],
  };
  const tasks = [
    task("a", "fixed", "2026-03-08T23:30:00", 600),
    task("b", "late", "2026-03-07", 60),
  ];
  const result = offline({ ...sample, calendar, tasks }).plan();
  assert.equal(result.report.changes[0].window.local, "10:00–11:00");
  assert.equal(result.evidence[0].longestGap, 120);
});
test("fragmentation changes actual assignments, pins and all subset alternatives", () => {
  const value = app.plan();
  const { report } = value;
  assert.deepEqual(
    report.changes.map((c) => c.window.local),
    ["09:30–10:15", "09:00–09:30", "10:00–11:00", "11:30–12:00"],
  );
  assert.throws(
    () => app.plan({ pins: [{ taskId: "receipts", date: "2026-03-11" }] }),
    /uninterrupted/,
  );
  for (let mask = 0; mask < 16; mask++) {
    const selected = report.changes.filter((_, i) => mask & (1 << i));
    const projection = value.inspect(selected.map((c) => c.item));
    assert.ok(!projection.choices[2].fits.includes("2026-03-11"));
    for (const c of selected) assert.ok(projection.choices[c.item - 1].fits.includes(c.to));
  }
  const pinned = app.plan({
    useCalendar: false,
    pins: [{ taskId: "receipts", date: "2026-03-11" }],
  });
  assert.equal(pinned.report.changes[0].window, undefined);
});
test("interval subtraction agrees with a minute bitmap across 100 overlapping profiles", () => {
  for (let i = 0; i < 100; i++) {
    const busy = Array.from({ length: 8 }, (_, j) => {
      const a = ((i * 19 + j * 37) % 200) - 25;
      return [a, a + 1 + ((j * i) % 42)];
    });
    const slots = subtract([[0, 180]], busy);
    const expected = Array.from({ length: 180 }, (_, m) => m).filter(
      (m) => !busy.some(([a, b]) => a <= m && m < b),
    );
    assert.deepEqual(
      slots.flatMap(([a, b]) => Array.from({ length: b - a }, (_, n) => n + a)),
      expected,
    );
    assert.equal(
      !!pack(slots, [25]),
      slots.some(([a, b]) => b - a >= 25),
    );
  }
});
test("snapshot validation fails closed for malformed calendar and history", () => {
  for (const event of [
    { start: "2026-03-10T09:00:00", end: "2026-03-10T12:00:00Z" },
    { startDate: monday, endDate: monday },
    { startDate: "2026-02-30", endDate: monday },
  ]) {
    assert.throws(() => offline({ ...sample, calendar: { ...sample.calendar, events: [event] } }));
  }
  assert.throws(() =>
    offline({
      ...sample,
      history: {
        coveredDays: [],
        completions: [{ eventId: "a", taskId: "b", completedAt: sample.asOf, minutes: -1 }],
      },
    }),
  );
});
test("default bundled MCP exposes only simulations, rejects writes and preserves previous plan on bad pins", async () => {
  await offlineClient(async (call, client) => {
    assert.equal(client.getServerVersion().version, "0.5.0");
    assert.equal((await call("weekly_retrospective")).last.completions, 10);
    const { preview } = await call("review_week");
    await call(
      "review_week",
      { fromPreview: preview, pins: [{ taskId: "pitch", date: "2026-03-13" }] },
      true,
    );
    assert.equal((await call("inspect_week", { preview, items: [1, 3] })).overloadMinutes, 0);
    await call("review_week", { fromPreview: preview, personalized: false });
    await call("inspect_week", { preview, items: [] }, true);
    await call("apply_changes", { preview, items: [1] }, true);
    await call("review_week", { path: "other.json" }, true);
  });
});
test("operator-supplied file uses the same offline MCP surface with different inputs", async () => {
  const dir = mkdtempSync(join(tmpdir(), "snapshot-test-"));
  try {
    const path = join(dir, "fixture.json");
    writeFileSync(
      path,
      JSON.stringify({ ...sample, history: { completions: [], coveredDays: [] }, tasks: [] }),
    );
    await offlineClient(
      async (call) => {
        assert.equal((await call("weekly_retrospective")).last.coveredDays, 0);
        assert.equal((await call("review_week")).active, 0);
      },
      ["--offline", path],
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test("unmatched commitments are cross-checked with active, assigned, non-recurring tasks", () => {
  assert.deepEqual(
    app.retro.stillOpen.map((t) => t.taskId),
    ["pitch"],
  );
  const more = ["other", "ritual", "missing"].map((taskId) => ({ taskId, date: "2026-03-04" }));
  const history = { ...sample.history, commitments: [...more, ...sample.history.commitments] };
  assert.equal(offline({ ...sample, history }).retro.stillOpenCount, 1);
});
test("an offline revision reports time-only changes with fresh preview identity", async () => {
  await offlineClient(async (call) => {
    const first = await call("review_week");
    const next = await call("review_week", { fromPreview: first.preview, useCalendar: false });
    assert.notEqual(first.preview, next.preview);
    const pitch = next.delta.find((d) => d.taskId === "pitch");
    assert.equal(pitch.previous, pitch.proposed);
    assert.equal(pitch.previousTime, "09:30–10:15");
    assert.equal(pitch.proposedTime, null);
  });
});
