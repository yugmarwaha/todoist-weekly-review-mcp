// Rebuild the bundled example entirely from invented records.
import { writeFileSync } from "node:fs";
import { fixture, instant } from "./fixture.mjs";
const { tasks, projects, user } = fixture();
const coveredDays = [],
  completions = [];
for (let w = 1; w <= 6; w++) {
  for (let d = 0; d < 7; d++) {
    const date = new Date(Date.parse("2026-03-09") + (d - 7 * w) * 86400000)
      .toISOString()
      .slice(0, 10);
    coveredDays.push(date);
    if (d >= 5) continue;
    const total = [120, 105, 75, 90, 60][d] + [0, 15, -15, 0, 0, 30][w - 1];
    for (let j = 0; j < 2; j++) {
      const event = {
        eventId: "e" + w + d + j,
        taskId: "task" + w + d + j,
        completedAt: date + "T" + (j ? 18 : 17) + ":00:00Z",
        minutes: j ? total - 30 : 30,
      };
      if (w === 1 && d === 4 && j) delete event.minutes;
      if (!j)
        event.deadline =
          d === 2 ? new Date(Date.parse(date) - 86400000).toISOString().slice(0, 10) : date;
      completions.push(event);
    }
  }
}
const commitments = [
  { taskId: "task100", date: "2026-03-02" },
  { taskId: "task110", date: "2026-03-03" },
  { taskId: "pitch", date: "2026-03-04" },
];
const events = [
  { start: "2026-03-10T09:00:00-07:00", end: "2026-03-10T09:30:00-07:00" },
  { start: "2026-03-11T09:30:00-07:00", end: "2026-03-11T11:00:00-07:00" },
  { start: "2026-03-11T10:45:00-07:00", end: "2026-03-11T11:30:00-07:00" },
  { start: "2026-03-12T09:00:00-07:00", end: "2026-03-12T10:00:00-07:00" },
  { startDate: "2026-03-14", endDate: "2026-03-15" },
];
const snapshot = {
  synthetic: true,
  asOf: instant,
  user: { id: user.id, zone: user.tz_info.timezone },
  tasks,
  projects,
  history: { coveredDays, completions, commitments },
  calendar: { start: "09:00", end: "12:00", events },
};
writeFileSync("src/sample.json", JSON.stringify(snapshot, null, 2) + "\n");
