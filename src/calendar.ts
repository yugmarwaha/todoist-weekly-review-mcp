import { z } from "zod";
import { timestamp, shift } from "./history.js";
import { localDateString } from "./dates.js";

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const busy = z.union([
  z.object({ start: timestamp, end: timestamp }).strict(),
  z.object({ startDate: z.string().date(), endDate: z.string().date() }).strict(),
]);
export const Calendar = z
  .object({ start: clock, end: clock, events: z.array(busy).max(5000) })
  .strict();
export type Calendar = z.infer<typeof Calendar>;
export type Slot = [number, number]; // half-open epoch minute interval
export type CalendarDay = { date: string; workMinutes: number; busyMinutes: number; slots: Slot[] };
const minute = 60000;
const size = (s: Slot) => s[1] - s[0];
export const total = (slots: Slot[]) => slots.reduce((n, s) => n + size(s), 0);

export function subtract(slots: Slot[], busy: Slot[]): Slot[] {
  const merged: Slot[] = [];
  for (const [a, b] of [...busy].sort((x, y) => x[0] - y[0])) {
    const last = merged.at(-1);
    if (last && last[1] >= a) last[1] = Math.max(last[1], b);
    else merged.push([a, b]);
  }
  const out: Slot[] = [];
  for (const [start, end] of slots) {
    let cursor = start;
    for (const [a, b] of merged) {
      if (a >= end) break;
      if (b <= cursor) continue;
      if (a > cursor) out.push([cursor, a]);
      cursor = Math.max(cursor, b);
    }
    if (cursor < end) out.push([cursor, end]);
  }
  return out;
}

function clockOf(zone: string) {
  const fmt = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: zone,
  });
  return (m: number) => fmt.format(new Date(m * minute));
}
// Walk real instants so skipped and repeated wall-clock minutes retain their true duration.
export function availability(calendar: Calendar, zone: string, now: Date) {
  if (calendar.start >= calendar.end)
    throw Error("Use a same-day working window with start before end.");
  const today = localDateString(now, zone);
  const slots = new Map(Array.from({ length: 7 }, (_, i) => [shift(today, i), [] as Slot[]]));
  const unavailable: Slot[] = [];
  const closed = new Set<string>();
  for (const e of calendar.events) {
    if ("startDate" in e) {
      if (e.endDate <= e.startDate) throw Error("All-day end must be exclusive.");
      for (const date of slots.keys())
        if (e.startDate <= date && date < e.endDate) closed.add(date);
    } else {
      if (Date.parse(e.start) >= Date.parse(e.end))
        throw Error("Busy interval must have positive length.");
      unavailable.push([
        Math.floor(Date.parse(e.start) / minute),
        Math.ceil(Date.parse(e.end) / minute),
      ]);
    }
  }
  const clock = clockOf(zone);
  const origin = Date.parse(today) / minute;
  for (let m = Math.ceil(+now / minute); m < origin + 8 * 1440; m++) {
    const time = clock(m);
    if (time < calendar.start || time >= calendar.end) continue;
    const intervals = slots.get(localDateString(new Date(m * minute), zone));
    if (!intervals) continue;
    const last = intervals.at(-1);
    if (last?.[1] === m) last[1]++;
    else intervals.push([m, m + 1]);
  }
  return [...slots].map(([date, work]) => {
    const open = closed.has(date) ? [] : subtract(work, unavailable);
    return { date, workMinutes: total(work), busyMinutes: total(work) - total(open), slots: open };
  });
}

// A floating time is a local wall reading. Probe both sides of a possible
// offset change and round-trip each candidate. Never guess a DST fold or gap.
const clocks = new Map<string, ReturnType<typeof clockOf>>();
export function fixedSlot(value: string, minutes: number, zone: string): Slot {
  let ms: number;
  if (/(Z|[+-]\d\d:\d\d)$/.test(value)) ms = Date.parse(value);
  else {
    const clock = clocks.get(zone) ?? clockOf(zone);
    clocks.set(zone, clock);
    const wall = Date.parse(value + "Z");
    const found = new Set<number>();
    for (const delta of [-86400000, 0, 86400000]) {
      const probe = Math.floor((wall + delta) / minute);
      const local = localDateString(new Date(probe * minute), zone) + "T" + clock(probe);
      const offset = Date.parse(local + ":00Z") - probe * minute;
      const candidate = wall - offset;
      if (
        localDateString(new Date(candidate), zone) === value.slice(0, 10) &&
        clock(candidate / minute) === value.slice(11, 16)
      )
        found.add(candidate);
    }
    if (found.size !== 1)
      throw Error("Ambiguous or invalid floating task time. Supply an explicit offset.");
    ms = [...found][0];
  }
  return [Math.floor(ms / minute), Math.ceil(ms / minute) + minutes];
}

// Reserve undated-in-time work from the end. Do not reuse these minutes when
// proposing a departure, so accepting only a subset stays safe.
export function reserve(slots: Slot[], minutes: number): Slot[] {
  const result = slots.map(([a, b]): Slot => [a, b]);
  while (minutes > 0 && result.length) {
    const last = result.at(-1)!;
    const take = Math.min(minutes, size(last));
    last[1] -= take;
    minutes -= take;
    if (last[0] === last[1]) result.pop();
  }
  return result;
}

export function pack(slots: Slot[], durations: number[]): Slot[] | null {
  const free = slots.map(([a, b]): Slot => [a, b]);
  const assigned: Slot[] = [];
  for (const minutes of durations) {
    const slot = free.find((s) => size(s) >= minutes);
    if (!slot) return null;
    assigned.push([slot[0], slot[0] + minutes]);
    slot[0] += minutes;
  }
  return assigned;
}
export function explainSlot(slot: Slot, zone: string) {
  const clock = clockOf(zone);
  return {
    local: clock(slot[0]) + "–" + clock(slot[1]),
    startUtc: new Date(slot[0] * minute).toISOString(),
    endUtc: new Date(slot[1] * minute).toISOString(),
  };
}
