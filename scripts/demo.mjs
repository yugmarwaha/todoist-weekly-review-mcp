import assert from "node:assert/strict";
import { createInterface } from "node:readline/promises";
import { harness } from "./harness.mjs";

const ui = process.argv.includes("--interactive")
  ? createInterface({ input: process.stdin, output: process.stdout })
  : null;
async function minutes() {
  if (!ui) return 45;
  for (;;) {
    const answer = (await ui.question("Minutes available Wednesday [45] ")).trim() || "45";
    if (/^\d+$/.test(answer) && Number(answer) <= 1440) return Number(answer);
    console.log("Choose 0 to 1440 minutes.");
  }
}
try {
  await harness(0, async ({ call, read, save, restart, forms, prompt }) => {
    const first = await call("review_week");
    console.log("OFFLINE · Monday 9 March 2026 ·", first.zone);
    const monday = first.days[0];
    console.log(
      `Monday ${monday.before} / ${monday.capacity} min. Pitch postponed ${first.repeated[0].postponed} times.`,
    );
    console.log("Portfolio · last open-task update", first.stalled[0].lastOpenTaskUpdate);
    for (const issue of first.attention)
      console.log(
        "Check",
        JSON.stringify(issue.untrustedTitle),
        issue.reason,
        issue.deadline ?? "",
      );
    const wed = await minutes();
    console.log(
      `\nReplan with ${wed} minutes Wednesday. All changes selected would give this week.`,
    );
    const count = read().calls.length;
    const plan = await call("review_week", {
      fromPreview: first.preview,
      capacity: [120, 120, wed, 120, 120, 0, 0],
    });
    console.table(plan.days);
    for (const e of plan.changes) {
      const old = first.changes.find((x) => x.taskId === e.taskId);
      console.log(
        `#${e.item} ${JSON.stringify(e.untrustedTitle)} · ${e.from ?? "unscheduled"} → ${e.to} · ${e.estimated ? "~" : ""}${e.minutes}m · ${e.why}${e.deadline ? " · deadline " + e.deadline : ""}${old?.to !== e.to ? " (was " + old?.to + ")" : ""}`,
      );
    }
    const { preview } = plan;
    const subset = await call("inspect_week", { preview, items: [1, 3] });
    console.log(
      "What if only 1 and 3? ·",
      subset.days.map((d) => d.after + "/" + d.capacity).join("  "),
    );
    console.log("Replan and preview ·", read().calls.length - count, "extra API calls");
    assert.equal(read().calls.length, count);
    const state = read();
    state.fault = { kind: "after", at: 2 };
    save(state);
    let selected = [];
    prompt(async (fields) => {
      if (!ui) {
        console.log("\nSimulated MCP approval · check 1 and 3. Leave 2 and 4 alone.");
        selected = [1, 3];
      } else {
        console.log("\nMCP confirmation · choose two or more to trigger a lost response.");
        for (const [key, field] of Object.entries(fields)) {
          if (/^y(es)?$/i.test((await ui.question(field.title + " [y/N] ")).trim()))
            selected.push(Number(key.slice(4)));
        }
      }
      return selected;
    });
    const args = { preview, items: plan.changes.map((e) => e.item) };
    const partial = await call("apply_changes", args, () => selected.length >= 2);
    assert.equal(forms.length, 1);
    if (!selected.length) {
      assert.equal(read().posts.length, 0);
      console.log("No changes.");
      return;
    }
    if (selected.length >= 2) console.log("Lost second acknowledgement ·", partial.message);
    await restart();
    console.log(
      "Restart ·",
      (await call("review_status")).items.map((i) => i.status),
    );
    const replay = { preview, items: selected.slice(0, 2) };
    const recovered = await call("apply_changes", replay);
    console.table(recovered.items);
    if (selected.length >= 2) assert.equal(recovered.items[selected[1] - 1].status, "matched");
    const before = read().calls.length;
    await call("apply_changes", replay);
    assert.deepEqual(
      read().posts.map((p) => p.task),
      replay.items.map((i) => plan.changes[i - 1].taskId),
    );
    assert.equal(read().calls.length, before);
    console.log("Replay · 0 calls, 0 duplicate writes. Pending items unchanged.");
    const actual = await call("review_week", { capacity: plan.days.map((d) => d.capacity) });
    console.log(
      "Actual load after recovery ·",
      actual.days.map((d) => d.before + "/" + d.capacity).join("  "),
    );
  });
} finally {
  ui?.close();
}
