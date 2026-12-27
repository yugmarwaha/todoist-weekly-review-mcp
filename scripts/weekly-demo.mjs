import { offlineClient } from "./offline-client.mjs";
import assert from "node:assert/strict";
import { createInterface } from "node:readline/promises";
const ui = process.argv.includes("--interactive")
  ? createInterface({ input: process.stdin, output: process.stdout })
  : null;
try {
  await offlineClient(async (call) => {
    const { last, previous, zone, stillOpen } = await call("weekly_retrospective");
    console.log("OFFLINE · Synthetic data ·", zone);
    console.log(
      last.start,
      "through",
      last.end,
      "·",
      last.completions,
      "completions vs",
      previous.completions,
      "previously",
    );
    console.log(
      last.estimatedMinutes,
      "estimated minutes ·",
      last.missingDurations,
      "duration missing ·",
      last.onTime,
      "of",
      last.deadlines,
      "deadlines met",
    );
    console.log(
      last.commitments.completedInPeriod,
      "of",
      last.commitments.tasks,
      "planned tasks matched to completions",
    );
    console.log("Still open ·", stillOpen.map((t) => JSON.stringify(t.untrustedTitle)).join(", "));
    const first = await call("review_week");
    const wed = first.evidence[2];
    console.log(
      "\nWednesday ·",
      wed.budget,
      "budget →",
      wed.median,
      "historical median →",
      wed.effective,
      "available · longest gap",
      wed.longestGap,
    );
    assert.equal(wed.longestGap, 30);
    function show(plan) {
      console.table(
        plan.changes.map((c) => ({
          item: c.item,
          task: c.untrustedTitle,
          date: c.to,
          time: c.window.local,
          minutes: c.minutes,
          reason: c.why,
        })),
      );
    }
    show(first);
    const next = [120, 120, 45, 120, 120, 0, 0];
    if (ui) {
      for (;;) {
        const v = (await ui.question("Wednesday budget [45] ")).trim() || "45";
        if (/^\d+$/.test(v) && +v <= 1440) {
          next[2] = +v;
          break;
        }
      }
    }
    const plan = await call("review_week", { fromPreview: first.preview, capacity: next });
    console.log(
      "Revised Wednesday budget",
      next[2],
      "min ·",
      plan.delta.length,
      "changed proposals",
    );
    show(plan);
    const items = [];
    for (const c of plan.changes) {
      if (
        ui
          ? /^y(es)?$/i.test((await ui.question("Include " + c.untrustedTitle + "? [y/N] ")).trim())
          : [1, 3].includes(c.item)
      )
        items.push(c.item);
    }
    const subset = await call("inspect_week", { preview: plan.preview, items });
    console.table(subset.days);
    console.log(
      "Selected",
      items.join(", ") || "none",
      "· remaining overload",
      subset.overloadMinutes,
      "min · simulation only, no writes.",
    );
  });
} finally {
  ui?.close();
}
