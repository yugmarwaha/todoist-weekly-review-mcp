import { offline } from "../src/offline.ts";
import sample from "../src/sample.json";
const planner = offline(sample);
const $ = (id) => document.getElementById(id);
const el = (tag, text, cls) => {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (cls) node.className = cls;
  return node;
};
const short = (date) =>
  date
    ? new Date(date).toLocaleDateString("en-US", {
        weekday: "short",
        day: "numeric",
        month: "short",
        timeZone: "UTC",
      })
    : "No date";
const names = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const initial = () => ({
  personalized: true,
  useCalendar: true,
  capacity: [120, 120, 120, 120, 120, 0, 0],
  estimate: 30,
  pins: [],
});
let input = initial(),
  report,
  scenario;
const checked = new Set();
const selection = () => report.changes.filter((c) => checked.has(c.taskId));
function plan(next, reset = false) {
  try {
    const newScenario = planner.plan(next);
    const nextReport = newScenario.report;
    // Never silently select a changed proposal.
    const keep = selectionIfAny().filter((c) =>
      nextReport.changes.some(
        (n) =>
          n.taskId === c.taskId &&
          n.to === c.to &&
          n.minutes === c.minutes &&
          n.window?.startUtc === c.window?.startUtc,
      ),
    );
    checked.clear();
    if (!reset) for (const c of keep) checked.add(c.taskId);
    report = nextReport;
    scenario = newScenario;
    input = next;
    $("error").textContent = "";
  } catch (error) {
    $("error").textContent = error.message + " Release a date lock or adjust capacity.";
  }
  render();
}
function selectionIfAny() {
  return report ? selection() : [];
}
const cards = names.map((name, i) => {
  const card = el("div", null, "day");
  const load = el("strong"),
    track = el("div", null, "track"),
    fill = el("i", null, "fill"),
    tick = el("i", null, "tick");
  track.append(fill, tick);
  const control = el("input");
  control.type = "number";
  control.min = "0";
  control.max = "1440";
  control.required = true;
  control.setAttribute("aria-label", name + " available minutes");
  control.onchange = () => {
    if (!control.reportValidity()) {
      control.value = input.capacity[i];
      return;
    }
    const capacity = [...input.capacity];
    capacity[i] = Number(control.value);
    plan({ ...input, capacity });
  };
  const breakdown = el("small");
  card.append(
    el("b", name + " " + (9 + i)),
    load,
    track,
    control,
    el("label", "budget"),
    breakdown,
  );
  $("week").append(card);
  return { card, load, fill, tick, control, breakdown };
});
function render() {
  const chosen = selection();
  const view = scenario.inspect(chosen.map((c) => c.item));
  view.days.forEach(({ before, after, capacity }, i) => {
    const { card, load, fill, tick, control } = cards[i];
    control.value = input.capacity[i];
    cards[i].breakdown.textContent = capacity + " min usable";
    card.classList.toggle("over", after > capacity);
    load.textContent = after + " min";
    const scale = Math.max(capacity, after, before, 1);
    fill.style.width = (100 * after) / scale + "%";
    tick.style.left = (100 * before) / scale + "%";
    tick.hidden = before === 0;
    card.title = names[i] + " · originally " + before + " min, now " + after + " of " + capacity;
  });
  const over = view.days.filter((d) => d.after > d.capacity);
  $("summary").classList.toggle("warn", !!over.length);
  $("summary").textContent = over.length
    ? over
        .map((d) => short(d.date) + " is " + (d.after - d.capacity) + " min over capacity")
        .join(" · ")
    : "Every day fits your budget. " +
      view.days.reduce((s, d) => s + d.capacity - d.after, 0) +
      " minutes remain across the week.";
  $("history").checked = input.personalized;
  $("calendar").checked = input.useCalendar;
  const w = scenario.evidence[2];
  $("why").textContent =
    "Wednesday · " +
    w.budget +
    " min budget" +
    (input.personalized ? " · " + w.median + " min median from " + w.samples + " Wednesdays" : "") +
    (input.useCalendar ? " · " + w.busy + " min busy · longest gap " + w.longestGap + " min" : "") +
    " · " +
    w.effective +
    " min usable";
  $("estimate").value = input.estimate;
  $("heading").textContent = "Proposed changes · " + chosen.length + " of " + report.changes.length;
  $("toggle").textContent =
    chosen.length === report.changes.length ? "Clear selection" : "Select all";
  $("toggle").disabled = !report.changes.length;
  $("preview").textContent = "Review " + chosen.length + " selected";
  $("preview").disabled = !chosen.length;
  $("tasks").replaceChildren();
  if (!report.changes.length)
    $("tasks").append(
      el("p", "No safe dates fit. Increase available minutes or lower the estimate."),
    );
  for (const c of report.changes) {
    const row = el("div", null, "row" + (checked.has(c.taskId) ? "" : " unchecked"));
    const check = el("input");
    check.type = "checkbox";
    check.id = "item" + c.item;
    check.checked = checked.has(c.taskId);
    check.onchange = () => {
      if (check.checked) checked.add(c.taskId);
      else checked.delete(c.taskId);
      render();
      $(check.id).focus();
    };
    const info = el("div"),
      label = el("label", c.untrustedTitle);
    label.htmlFor = check.id;
    const evidence = c.deadline
      ? "Due by " + short(c.deadline)
      : c.why === "overload"
        ? c.load + " / " + c.capacity + " min"
        : c.why === "stalled"
          ? "Quiet project"
          : c.why;
    info.append(
      label,
      el(
        "small",
        short(c.from) +
          " → " +
          short(c.to) +
          (c.window ? " · " + c.window.local : "") +
          " · " +
          (c.estimated ? "~" : "") +
          c.minutes +
          " min · " +
          evidence,
      ),
    );
    const actions = el("div"),
      select = el("select");
    select.setAttribute("aria-label", "Pin " + c.untrustedTitle + " to a date");
    select.add(new Option("Auto", ""));
    for (const date of view.choices[c.item - 1].fits) select.add(new Option(short(date), date));
    select.value = input.pins.find((p) => p.taskId === c.taskId)?.date ?? "";
    select.onchange = () => {
      const pins = input.pins.filter((p) => p.taskId !== c.taskId);
      if (select.value) pins.push({ taskId: c.taskId, date: select.value });
      plan({ ...input, pins });
    };
    actions.append(select, el("small", select.value ? "Date locked" : "Lock a date"));
    row.append(check, info, actions);
    $("tasks").append(row);
  }
  const signals = $("signals");
  signals.replaceChildren();
  for (const a of report.attention)
    signals.append(
      el("b", a.untrustedTitle),
      el("p", a.reason + (a.deadline ? " · " + short(a.deadline) : "")),
    );
  const repeated = report.repeated[0],
    quiet = report.stalled[0];
  if (repeated)
    signals.append(
      el("b", repeated.untrustedTitle),
      el("p", repeated.postponed + " postponements · deadline " + short(repeated.deadline)),
    );
  if (quiet)
    signals.append(
      el("b", quiet.untrustedName),
      el("p", "Last open-task update " + short(quiet.lastOpenTaskUpdate)),
    );
}
$("toggle").onclick = () => {
  const all = selection().length === report.changes.length;
  checked.clear();
  if (!all) report.changes.forEach((c) => checked.add(c.taskId));
  render();
};
$("short").onclick = () => {
  const capacity = [...input.capacity];
  capacity[2] = 45;
  plan({ ...input, capacity });
};
$("reset").onclick = () => plan(initial(), true);
$("estimate").onchange = () => plan({ ...input, estimate: Number($("estimate").value) });
$("preview").onclick = () => {
  $("details").replaceChildren(
    ...selection().map((c) =>
      el(
        "li",
        c.untrustedTitle +
          " · " +
          short(c.from) +
          " → " +
          short(c.to) +
          (c.window ? " · " + c.window.local : "") +
          " · " +
          c.minutes +
          " min",
      ),
    ),
  );
  $("receipt").showModal();
};
$("close").onclick = () => $("receipt").close();
$("calendar").onchange = () => plan({ ...input, useCalendar: $("calendar").checked });
$("history").onchange = () => plan({ ...input, personalized: $("history").checked });
const { last, previous } = planner.retro;
for (const [value, label] of [
  [last.completions, "completions"],
  [last.estimatedMinutes + " min", "estimated work"],
  [last.onTime + " / " + last.deadlines, "deadlines met"],
  [last.commitments.completedInPeriod + " / " + last.commitments.tasks, "planned tasks completed"],
]) {
  const cell = el("div");
  cell.append(el("strong", value), el("small", label));
  $("metrics").append(cell);
}
$("context").textContent =
  "Previous week · " +
  previous.completions +
  " completions. " +
  last.missingDurations +
  " missing duration last week, so estimated minutes cannot be compared. Still open · " +
  planner.retro.stillOpen.map((t) => t.untrustedTitle).join(", ");
plan(initial());
