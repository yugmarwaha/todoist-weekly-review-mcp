import { Slot, subtract, pack } from "./calendar.js";
import type { week } from "./week.js";
type Report = ReturnType<typeof week>["report"];

// Keep the original workload reserved even if the selection moves work away.
// Alternative dates are individually feasible while retaining the other choices.
export function project(report: Report, items: number[], slots?: Slot[][]) {
  const selected = new Set(items);
  if (selected.size !== items.length || items.some((i) => !report.changes[i - 1]))
    throw Error("Choose unique item numbers from this week.");
  const days = report.days.map(({ date, capacity, before }) => ({
    date,
    capacity,
    before,
    after: before,
  }));
  const arrivals = new Map(days.map((d) => [d.date, 0]));
  const changes = report.changes.filter((c) => selected.has(c.item));
  for (const c of changes) {
    const from = days.find((d) => d.date === c.from);
    if (from) from.after -= c.minutes;
    days.find((d) => d.date === c.to)!.after += c.minutes;
    arrivals.set(c.to, arrivals.get(c.to)! + c.minutes);
  }
  const overload = days.reduce((n, d) => n + Math.max(0, d.after - d.capacity), 0);
  const moved = changes.reduce((n, c) => n + c.minutes, 0);
  const choices = report.changes.map((c) => {
    const available = days
      .map((d, i) => ({
        contiguous:
          !slots ||
          !!pack(
            subtract(
              slots[i],
              changes
                .filter((x) => x.item !== c.item && x.to === d.date)
                .map((x) => [
                  Date.parse(x.window!.startUtc) / 60000,
                  Date.parse(x.window!.endUtc) / 60000,
                ]),
            ),
            [c.minutes],
          ),
        date: d.date,
        free:
          d.capacity -
          d.before -
          arrivals.get(d.date)! +
          (selected.has(c.item) && d.date === c.to ? c.minutes : 0),
      }))
      .filter((d) => d.date !== c.from && (!c.deadline || d.date <= c.deadline));
    return {
      item: c.item,
      taskId: c.taskId,
      to: c.to,
      minutes: c.minutes,
      fits: available.filter((d) => d.contiguous && d.free >= c.minutes).map((d) => d.date),
    };
  });
  return { days, items, movedMinutes: moved, overloadMinutes: overload, choices };
}

export function compare(previous: Report, current: Report) {
  const before = new Map(previous.changes.map((c) => [c.taskId, c]));
  const after = new Map(current.changes.map((c) => [c.taskId, c]));
  return [...new Set([...before.keys(), ...after.keys()])].flatMap((taskId) => {
    const a = before.get(taskId),
      b = after.get(taskId);
    if (a?.to === b?.to && a?.window?.startUtc === b?.window?.startUtc && a?.minutes === b?.minutes)
      return [];
    return [
      {
        taskId,
        previous: a?.to ?? null,
        proposed: b?.to ?? null,
        ...(a?.window || b?.window
          ? { previousTime: a?.window?.local ?? null, proposedTime: b?.window?.local ?? null }
          : {}),
        ...(a && b && a.minutes !== b.minutes
          ? { previousMinutes: a.minutes, proposedMinutes: b.minutes }
          : {}),
      },
    ];
  });
}
