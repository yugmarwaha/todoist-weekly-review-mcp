import { z } from "zod";
import { calendarDay } from "./dates.js";

const day = z.string().date();
export const timestamp = z
  .string()
  .datetime({ offset: true })
  .refine((s) => {
    try {
      calendarDay(s, "UTC");
      return Number.isFinite(Date.parse(s));
    } catch {
      return false;
    }
  }, "Use a valid timestamp with a UTC offset");
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/);
export const History = z
  .object({
    // Coverage certifies the whole day was exported, including days with no completions.
    coveredDays: z.array(day).max(366),
    completions: z
      .array(
        z
          .object({
            eventId: id,
            taskId: id,
            completedAt: timestamp,
            minutes: z.number().int().min(1).max(1440).optional(),
            deadline: day.optional(),
          })
          .strict(),
      )
      .max(50000),
    commitments: z
      .array(z.object({ taskId: id, date: day }).strict())
      .max(5000)
      .optional(),
  })
  .strict();
export type History = z.infer<typeof History>;
export const shift = (date: string, n: number) =>
  new Date(Date.parse(date) + n * 86400000).toISOString().slice(0, 10);

export function analyze(history: History, today: string, zone: string) {
  const coverage = new Set(history.coveredDays);
  const events = new Map<string, string>();
  const days = new Map<string, History["completions"]>();
  for (const e of history.completions) {
    const value = JSON.stringify(e);
    if (events.has(e.eventId)) {
      if (events.get(e.eventId) !== value) throw Error("Conflicting completion IDs.");
      continue;
    }
    events.set(e.eventId, value);
    const date = calendarDay(e.completedAt, zone);
    if (date >= today) continue;
    const list = days.get(date) ?? [];
    list.push(e);
    days.set(date, list);
  }
  function summarize(end: string) {
    const start = shift(end, -6);
    const records = Array.from({ length: 7 }, (_, i) => shift(start, i));
    const entries = records.flatMap((date) => days.get(date) ?? []);
    const known = entries.filter((e) => e.minutes !== undefined);
    const deadlines = entries.filter((e) => e.deadline);
    const covered = records.filter((date) => coverage.has(date)).length;
    const planned = history.commitments?.filter((c) => c.date >= start && c.date <= end);
    const completed = new Set(entries.map((e) => e.taskId));
    const unique = new Set(planned?.map((p) => p.taskId));
    const done = [...unique].filter((id) => completed.has(id)).length;
    return {
      start,
      end,
      coveredDays: covered,
      completions: entries.length,
      estimatedMinutes: known.reduce((n, e) => n + e.minutes!, 0),
      missingDurations: entries.length - known.length,
      deadlines: deadlines.length,
      onTime: deadlines.filter((e) => calendarDay(e.completedAt, zone) <= e.deadline!).length,
      ...(planned
        ? {
            commitments: {
              tasks: unique.size,
              completedInPeriod: done,
              unmatched: covered === 7 ? unique.size - done : null,
            },
          }
        : {}),
    };
  }
  const last = summarize(shift(today, -1)),
    previous = summarize(shift(today, -8));
  const comparable = last.coveredDays === 7 && previous.coveredDays === 7;
  const suggestions = Array.from({ length: 7 }, (_, i) => {
    const date = shift(today, i);
    const samples: number[] = [];
    let incomplete = 0;
    for (let w = 1; w <= 6; w++) {
      const past = shift(date, -7 * w);
      const entries = days.get(past) ?? [];
      if (!coverage.has(past) || entries.some((e) => e.minutes === undefined)) {
        incomplete++;
        continue;
      }
      const total = entries.reduce((n, e) => n + e.minutes!, 0);
      if (total > 1440) {
        incomplete++;
        continue;
      }
      samples.push(total);
    }
    samples.sort((a, b) => a - b);
    const n = samples.length;
    const median =
      n >= 3
        ? Math.floor((samples[Math.floor((n - 1) / 2)] + samples[Math.floor(n / 2)]) / 2)
        : null;
    return { date, medianMinutes: median, samples: n, excluded: incomplete };
  });
  return {
    last,
    previous,
    change: comparable
      ? {
          completions: last.completions - previous.completions,
          estimatedMinutes:
            last.missingDurations + previous.missingDurations
              ? null
              : last.estimatedMinutes - previous.estimatedMinutes,
        }
      : null,
    suggestions,
    duplicatesIgnored: history.completions.length - events.size,
    basis:
      "Completed-task estimates, not tracked time. Median of at least three complete matching weekdays in six weeks. Null means insufficient evidence.",
  };
}
