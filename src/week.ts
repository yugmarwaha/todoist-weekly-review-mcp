import {
  CalendarDay,
  Slot,
  subtract,
  pack,
  reserve,
  total,
  explainSlot,
  fixedSlot,
} from "./calendar.js";
import { z } from "zod";
import { calendarDay, localDateString } from "./dates.js";
import type { TodoistProject } from "./todoist.js";

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/);
export const Task = z.object({
  id,
  labels: z.array(z.string()).optional(),
  parent_id: id.nullish(),
  project_id: id,
  content: z.string(),
  priority: z.number().int().min(1).max(4),
  due: z
    .object({
      date: z.string(),
      is_recurring: z.boolean().optional(),
      timezone: z.string().nullish(),
      string: z.string().optional(),
    })
    .nullable(),
  deadline: z.object({ date: z.string().date() }).nullish(),
  duration: z
    .object({
      amount: z.number().int().positive().max(2147483647),
      unit: z.enum(["minute", "day"]),
    })
    .nullish(),
  checked: z.boolean().optional(),
  is_deleted: z.boolean().optional(),
  completed_at: z.string().nullish(),
  responsible_uid: id.nullish(),
  updated_at: z.string().nullish(),
  added_at: z.string().nullish(),
  postponed_count: z.number().int().nonnegative().nullish(),
});
export type Task = z.infer<typeof Task>;
export const options = {
  skip: z
    .array(id)
    .max(50)
    .optional()
    .describe("Keep these task IDs unchanged. They still count toward load."),
  pins: z
    .array(z.object({ taskId: id, date: z.string().date() }).strict())
    .max(12)
    .optional()
    .describe(
      "Reserve specific destination dates for these tasks. Reject unsafe or impossible dates.",
    ),
  estimates: z
    .array(z.object({ taskId: id, minutes: z.number().int().min(1).max(1440) }).strict())
    .max(50)
    .optional()
    .describe("Per-task estimates for missing durations only. No duration writes."),
  capacity: z
    .array(z.number().int().min(0).max(1440))
    .length(7)
    .optional()
    .describe(
      "Available minutes today through day seven in account time. Default 120 weekdays, 0 weekends.",
    ),
  estimate: z
    .number()
    .int()
    .min(1)
    .max(1440)
    .optional()
    .describe("Minutes for missing duration, default 30"),
  limit: z.number().int().min(1).max(12).optional().describe("Maximum date changes, default 5"),
};
export const Input = z.object(options).strict();
export const quote = (s: string) =>
  Array.from(s.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " "))
    .slice(0, 96)
    .join("");
const dayMs = 86400000;

type Placement = {
  from: string | null;
  to: string;
  deadline?: string;
  why: string;
  minutes: number;
  madeRoomFor?: string;
};
// When a block won't fit, try moving one prior flexible arrival. Never borrow
// space from a departure or change a pinned date. Search at most 12 × 7 slots.
function makeRoom(
  edits: { view: Placement }[],
  days: { date: string; after: number }[],
  free: number[],
  request: { taskId: string; minutes: number; from: string | null; deadline?: string },
  fits: (index: number, replace?: number) => boolean,
  slots?: Slot[][],
) {
  for (let n = edits.length - 1; n >= 0; n--) {
    const earlier = edits[n].view;
    if (
      earlier.why === "pinned" ||
      earlier.to === request.from ||
      (request.deadline && earlier.to > request.deadline)
    )
      continue;
    const slot = days.findIndex((d) => d.date === earlier.to);
    if (free[slot] + earlier.minutes < request.minutes || !fits(slot, n)) continue;
    const next = days.findIndex(
      (d, i) =>
        i !== slot &&
        d.date !== earlier.from &&
        (!earlier.deadline || d.date <= earlier.deadline) &&
        free[i] >= earlier.minutes &&
        (!slots ||
          !!pack(
            slots[i],
            edits.filter((e, j) => j === n || e.view.to === d.date).map((e) => e.view.minutes),
          )),
    );
    if (next < 0) continue;
    free[slot] += earlier.minutes;
    days[slot].after -= earlier.minutes;
    free[next] -= earlier.minutes;
    days[next].after += earlier.minutes;
    earlier.to = days[next].date;
    earlier.madeRoomFor = request.taskId;
    return slot;
  }
  return -1;
}
export function week(
  raw: unknown[],
  projects: TodoistProject[],
  user: { id: string; zone: string },
  input: z.infer<typeof Input>,
  now = new Date(),
) {
  return planWeek(
    raw.map((t) => Task.parse(t)),
    projects,
    user,
    input,
    now,
  );
}

// Internal fast path for a validated session snapshot.
export function planWeek(
  raw: Task[],
  projects: TodoistProject[],
  user: { id: string; zone: string },
  input: z.infer<typeof Input>,
  now = new Date(),
  calendar?: CalendarDay[],
) {
  input = Input.parse(input);
  const skip = new Set(input.skip);
  const pins = new Map(input.pins?.map((p) => [p.taskId, p.date]));
  const estimates = new Map(input.estimates?.map((p) => [p.taskId, p.minutes]));
  if (
    pins.size !== (input.pins?.length ?? 0) ||
    estimates.size !== (input.estimates?.length ?? 0) ||
    skip.size !== (input.skip?.length ?? 0)
  )
    throw Error("Duplicate task in planning constraints.");
  if (pins.size > (input.limit ?? 5)) throw Error("Increase the change limit to fit all pins.");
  const { zone } = user;
  const today = localDateString(now, zone);
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(Date.parse(today) + i * dayMs);
    return {
      date: d.toISOString().slice(0, 10),
      capacity: input.capacity?.[i] ?? (d.getUTCDay() % 6 ? 120 : 0),
      before: 0,
      after: 0,
    };
  });
  const end = days[6].date;
  const byDate = new Map(days.map((d) => [d.date, d]));
  const names = new Map(projects.map((p) => [p.id, quote(p.name)]));
  const groups = new Map<string, { open: number; latest: string; scheduled: boolean }>();
  const seen = new Set<string>();
  const estimate = input.estimate ?? 30;
  let estimated = 0;
  const rows = raw
    .filter(
      (t) =>
        !t.checked &&
        !t.is_deleted &&
        !t.completed_at &&
        (!t.responsible_uid || t.responsible_uid === user.id),
    )
    .map((t) => {
      if (seen.has(t.id)) throw new Error("Duplicate task across pages. Refresh review.");
      seen.add(t.id);
      const due = t.due && calendarDay(t.due.date, zone);
      const source = due ? byDate.get(due) : undefined;
      if (estimates.has(t.id) && t.duration)
        throw Error("Cannot replace a recorded duration with an estimate.");
      const minutes = t.duration
        ? t.duration.amount * (t.duration.unit === "day" ? 1440 : 1)
        : (estimates.get(t.id) ?? estimate);
      if (source) {
        source.before += minutes;
        source.after += minutes;
        if (!t.duration) estimated++;
      }
      const stamp = t.updated_at ?? t.added_at;
      const last = stamp ? calendarDay(stamp, zone) : "unknown";
      const g = groups.get(t.project_id) ?? { open: 0, latest: "", scheduled: false };
      g.open++;
      if (last > g.latest) g.latest = last;
      if (due && due >= today) g.scheduled = true;
      groups.set(t.project_id, g);
      return { t, due, source, minutes, deadline: t.deadline?.date, g };
    });
  for (const key of [...skip, ...pins.keys(), ...estimates.keys()]) {
    if (!seen.has(key)) throw Error("Unknown or unavailable task in planning constraints.");
    if (skip.has(key) && pins.has(key)) throw Error("Cannot both pin and skip the same task.");
  }
  const fixed = calendar
    ? rows
        .filter(
          (r) =>
            r.t.due?.date.includes("T") &&
            r.due! <= end &&
            Date.parse(r.due!) + (r.minutes + 2880) * 60000 >= Date.parse(today),
        )
        .map((r) => fixedSlot(r.t.due!.date, r.minutes, zone))
    : [];
  const slots = calendar?.map((d, i) => {
    if (d.date !== days[i].date) throw Error("Calendar and planning dates differ.");
    const timed = rows.filter((r) => r.source === days[i] && r.t.due!.date.includes("T"));
    const fixedMinutes = timed.reduce((a, r) => a + r.minutes, 0);
    const open = subtract(d.slots, fixed);
    const day = days[i];
    day.capacity = Math.min(day.capacity, total(open) + fixedMinutes);
    return reserve(open, day.before - fixedMinutes);
  });
  const stalled = [...groups]
    .filter(
      ([, g]) =>
        !g.scheduled &&
        g.latest !== "unknown" &&
        Date.parse(today) - Date.parse(g.latest) >= 30 * dayMs,
    )
    .map(([projectId, g]) => ({
      projectId,
      untrustedName: names.get(projectId),
      open: g.open,
      lastOpenTaskUpdate: g.latest,
    }))
    .sort((a, b) => a.lastOpenTaskUpdate.localeCompare(b.lastOpenTaskUpdate));
  const stalledIds = new Set(stalled.map((p) => p.projectId));
  const describe = ({ t, due, deadline }: (typeof rows)[number]) => ({
    taskId: t.id,
    untrustedTitle: quote(t.content),
    projectId: t.project_id,
    priority: t.priority,
    from: due,
    deadline,
    postponed: t.postponed_count ?? undefined,
  });
  const repeated = rows
    .filter((r) => (r.t.postponed_count ?? 0) >= 2)
    .sort((a, b) => b.t.postponed_count! - a.t.postponed_count!);
  const edits: {
    task: Task;
    view: Placement &
      ReturnType<typeof describe> & {
        item: number;
        estimated: boolean;
        window?: ReturnType<typeof explainSlot>;
      };
  }[] = [];
  const attention = [];
  const picked = new Set<string>();
  // Reserve original loads even when moving work off a day. Any subset of
  // the preview can then be accepted independently without double booking.
  const free = days.map((d) => d.capacity - d.before);
  rows.sort(
    (a, b) =>
      Number(pins.has(b.t.id)) - Number(pins.has(a.t.id)) ||
      (a.deadline ?? "9999-12-31").localeCompare(b.deadline ?? "9999-12-31") ||
      Number(!!b.due) - Number(!!a.due) ||
      Number(!!a.source) - Number(!!b.source) ||
      (a.source ? a.t.priority - b.t.priority : b.t.priority - a.t.priority) ||
      (b.t.postponed_count ?? 0) - (a.t.postponed_count ?? 0) ||
      a.t.id.localeCompare(b.t.id),
  );
  for (const r of rows) {
    const { t, due, deadline, source, minutes, g } = r;
    const pin = pins.get(t.id);
    const why = pin
      ? "pinned"
      : deadline && (deadline < today || (due ? due > deadline : deadline <= end))
        ? "deadline risk"
        : due && due < today
          ? "overdue"
          : source && source.before > source.capacity && source.after > source.capacity
            ? "overload"
            : !due && !deadline && stalledIds.has(t.project_id) && !picked.has(t.project_id)
              ? "stalled"
              : null;
    if (!why) continue;
    const evidence = {
      ...describe(r),
      why,
      minutes,
      estimated: !t.duration,
      ...(why === "overload" ? { load: source!.before, capacity: source!.capacity } : {}),
      ...(why === "stalled" ? { lastOpenTaskUpdate: g.latest } : {}),
    };
    const protectedReason = t.due?.is_recurring
      ? "recurring"
      : t.due && (t.due.is_recurring !== false || t.due.date !== due || t.due.timezone)
        ? "timed or uncertain"
        : deadline && deadline < today
          ? "deadline passed"
          : null;
    const fits = (index: number, replace?: number) =>
      !slots ||
      !!pack(slots[index], [
        ...edits
          .filter((e, j) => j !== replace && e.view.to === days[index].date)
          .map((e) => e.view.minutes),
        minutes,
      ]);
    let i = days.findIndex(
      (d, i) =>
        (!pin || d.date === pin) &&
        free[i] >= minutes &&
        d.date !== due &&
        (!deadline || d.date <= deadline) &&
        fits(i),
    );
    if (pin && (protectedReason || i < 0)) {
      const day = days.findIndex((d) => d.date === pin);
      const conflict =
        protectedReason ??
        (day < 0
          ? "outside this week"
          : pin === due
            ? "already scheduled there"
            : deadline && pin > deadline
              ? "after deadline"
              : free[day] >= minutes
                ? "no uninterrupted window"
                : `needs ${minutes} min, ${Math.max(0, free[day])} min available`);
      throw Error(`Cannot pin ${t.id} to ${pin}: ${conflict}. Previous preview unchanged.`);
    }
    if (i < 0 && !skip.has(t.id) && !protectedReason && edits.length < (input.limit ?? 5)) {
      i = makeRoom(edits, days, free, evidence, fits, slots);
    }
    const fragmented =
      slots &&
      i < 0 &&
      days.some(
        (d, j) => d.date !== due && (!deadline || d.date <= deadline) && free[j] >= minutes,
      );
    if (skip.has(t.id) || protectedReason || i < 0 || edits.length >= (input.limit ?? 5)) {
      attention.push({
        ...evidence,
        reason: skip.has(t.id)
          ? "skipped"
          : (protectedReason ??
            (fragmented ? "no uninterrupted window" : i < 0 ? "no room" : "preview limit")),
      });
      continue;
    }
    picked.add(t.project_id);
    free[i] -= minutes;
    days[i].after += minutes;
    if (source) source.after -= minutes;
    edits.push({ task: t, view: { item: edits.length + 1, ...evidence, to: days[i].date } });
  }
  slots?.forEach((blocks, i) => {
    const assigned = edits.filter((e) => e.view.to === days[i].date);
    const packed = pack(
      blocks,
      assigned.map((e) => e.view.minutes),
    );
    if (!packed) throw Error("Invalid calendar assignment");
    assigned.forEach((e, j) => (e.view.window = explainSlot(packed[j], zone)));
  });
  const unresolved = attention.filter(
    (a) => a.why !== "overload" || byDate.get(a.from!)!.after > byDate.get(a.from!)!.capacity,
  );
  return {
    edits,
    slots,
    report: {
      zone,
      today,
      active: rows.length,
      estimate,
      estimatedOnCalendar: estimated,
      days,
      repeatedCount: repeated.length,
      repeated: repeated.slice(0, 3).map(describe),
      stalledCount: stalled.length,
      stalled: stalled.slice(0, 3),
      changes: edits.map((e) => e.view),
      attentionCount: unresolved.length,
      attention: unresolved.slice(0, 4),
    },
  };
}
