import { z } from "zod";
import { Calendar, availability, total } from "./calendar.js";
import { analyze, History, timestamp } from "./history.js";
import { calendarDay, localDateString } from "./dates.js";
import { Task, Input, planWeek, quote } from "./week.js";
import { project } from "./scenario.js";

export const Snapshot = z
  .object({
    synthetic: z.boolean(),
    asOf: timestamp,
    user: z.object({ id: z.string().min(1), zone: z.string().min(1) }).strict(),
    tasks: z.array(Task).max(20000),
    projects: z.array(z.object({ id: z.string(), name: z.string() })).max(5000),
    history: History,
    calendar: Calendar,
  })
  .strict();

export const Settings = Input.extend({
  personalized: z
    .boolean()
    .optional()
    .describe(
      "Cap daily budgets by median completed-task minutes when at least three matching weekdays are covered. Default true.",
    ),
  useCalendar: z
    .boolean()
    .optional()
    .describe("Respect working hours and busy intervals in the snapshot. Default true."),
});
export function offline(raw: unknown) {
  const { asOf, user, tasks, projects, history, calendar, synthetic } = Snapshot.parse(raw);
  const now = new Date(asOf);
  const summary = analyze(history, localDateString(now, user.zone), user.zone);
  const inLast = (date: string) => date >= summary.last.start && date <= summary.last.end;
  const outstanding = new Set(
    history.commitments?.filter((c) => inLast(c.date)).map((c) => c.taskId),
  );
  for (const e of history.completions)
    if (inLast(calendarDay(e.completedAt, user.zone))) outstanding.delete(e.taskId);
  const open = tasks.filter(
    (t) =>
      outstanding.has(t.id) &&
      !t.checked &&
      !t.completed_at &&
      !t.is_deleted &&
      (!t.responsible_uid || t.responsible_uid === user.id) &&
      (!t.due || t.due.is_recurring === false),
  );
  const retro = {
    ...summary,
    stillOpenCount: open.length,
    stillOpen: open.slice(0, 3).map((t) => ({ taskId: t.id, untrustedTitle: quote(t.content) })),
  };
  const windows = availability(calendar, user.zone, now);
  function plan(options: z.infer<typeof Settings> = {}) {
    const { personalized = true, useCalendar = true, ...input } = Settings.parse(options);
    const budgets = retro.suggestions.map(
      ({ date }, i) => input.capacity?.[i] ?? (new Date(date).getUTCDay() % 6 ? 120 : 0),
    );
    const capacity = budgets.map((v, i) =>
      Math.min(v, personalized ? (retro.suggestions[i].medianMinutes ?? v) : v),
    );
    const { report, slots } = planWeek(
      tasks,
      projects,
      user,
      { ...input, capacity },
      now,
      useCalendar ? windows : undefined,
    );
    const evidence = report.days.map((day, i) => ({
      date: day.date,
      budget: budgets[i],
      median: retro.suggestions[i].medianMinutes,
      samples: retro.suggestions[i].samples,
      ...(slots
        ? {
            busy: windows[i].busyMinutes,
            openAfterReservations: total(slots[i]),
            longestGap: Math.max(0, ...slots[i].map(([a, b]) => b - a)),
          }
        : {}),
      effective: day.capacity,
    }));
    return {
      report,
      evidence,
      personalized,
      useCalendar,
      inspect: (items: number[]) => project(report, items, slots),
    };
  }
  return { retro, plan, asOf, zone: user.zone, synthetic };
}
