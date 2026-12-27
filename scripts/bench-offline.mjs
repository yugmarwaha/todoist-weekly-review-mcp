import { offlineClient } from "./offline-client.mjs";
import { fixture } from "./fixture.mjs";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { analyze, shift } from "../dist/history.js";
import assert from "node:assert/strict";
const sample = JSON.parse(readFileSync("src/sample.json", "utf8"));
const home = mkdtempSync(join(tmpdir(), "offline-bench-"));
const round = (v) => +v.toFixed(1);
const median = (a) => round([...a].sort((a, b) => a - b)[Math.floor(a.length / 2)]);
console.log("0.5 offline · SDK client and bundled server · one warmup then seven trials");
try {
  for (const size of [10, 5000]) {
    const file = join(home, "sample.json");
    writeFileSync(file, JSON.stringify({ ...sample, tasks: fixture(size).tasks }));
    const start = performance.now();
    await offlineClient(
      async (call) => {
        const ready = performance.now() - start;
        const times = [],
          retros = [],
          revisions = [];
        let bytes;
        for (let i = 0; i < 8; i++) {
          const t0 = performance.now();
          await call("weekly_retrospective");
          const t1 = performance.now();
          const plan = await call("review_week");
          const t2 = performance.now();
          const revision = await call("review_week", {
            fromPreview: plan.preview,
            capacity: [120, 120, 45, 120, 120, 0, 0],
          });
          await call("inspect_week", { preview: revision.preview, items: [1] });
          const t3 = performance.now();
          bytes = Buffer.byteLength(JSON.stringify(plan));
          if (i) {
            retros.push(t1 - t0);
            times.push(t2 - t1);
            revisions.push(t3 - t2);
          }
          const ordered = plan.changes
            .map((c) => c.window)
            .sort((a, b) => a.startUtc.localeCompare(b.startUtc));
          for (let j = 1; j < ordered.length; j++)
            assert.ok(ordered[j].startUtc >= ordered[j - 1].endUtc);
        }
        console.log({
          tasks: size,
          startupMs: round(ready),
          retroMs: median(retros),
          weekMs: median(times),
          revisionAndSubsetMs: median(revisions),
          bytes,
        });
      },
      ["--offline", file],
    );
  }
} finally {
  rmSync(home, { recursive: true, force: true });
}

// Predict the final three fixture weeks using only dates before each evaluation week.
// Evaluate the proxy (completed estimated minutes) rather than human availability.
const errors = [],
  baseline = [];
for (const lookback of [3, 2, 1]) {
  const today = shift("2026-03-09", -lookback * 7);
  const history = {
    coveredDays: sample.history.coveredDays.filter((d) => d < today),
    completions: sample.history.completions.filter((e) => e.completedAt.slice(0, 10) < today),
  };
  const { suggestions } = analyze(history, today, sample.user.zone);
  for (const { date, medianMinutes } of suggestions.slice(0, 5)) {
    const observed = sample.history.completions.filter((e) => e.completedAt.slice(0, 10) === date);
    if (medianMinutes === null || observed.some((e) => !e.minutes)) continue;
    const actual = observed.reduce((n, e) => n + e.minutes, 0);
    errors.push(Math.abs(Math.min(120, medianMinutes) - actual));
    baseline.push(Math.abs(120 - actual));
  }
}
const mean = (a) => round(a.reduce((s, v) => s + v, 0) / a.length);
console.log("Synthetic walk-forward forecast · mean absolute error in completed estimate minutes", {
  weekdays: errors.length,
  personalized: mean(errors),
  fixed120: mean(baseline),
});
assert.equal(errors.length, 14);
