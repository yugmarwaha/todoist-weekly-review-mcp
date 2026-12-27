import { z } from "zod";
import { calendarDay } from "./dates.js";
import { Task } from "./week.js";
import { closeTask, moveTask, updateTask, paginate, getAllProjects } from "./todoist.js";

const taskId = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/);
const literal = z
  .string()
  .trim()
  .min(1)
  .max(160)
  .regex(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u);
export const manual = z.discriminatedUnion("action", [
  z
    .object({
      taskId,
      action: z.literal("reschedule"),
      params: z.object({ dueDate: z.string().date() }).strict(),
    })
    .strict(),
  z
    .object({
      taskId,
      action: z.literal("set_priority"),
      params: z.object({ priority: z.number().int().min(1).max(4) }).strict(),
    })
    .strict(),
  z
    .object({
      taskId,
      action: z.literal("reword"),
      params: z.object({ content: literal }).strict(),
    })
    .strict(),
  z
    .object({
      taskId,
      action: z.literal("apply_label"),
      params: z.object({ label: literal.max(60) }).strict(),
    })
    .strict(),
  z
    .object({
      taskId,
      action: z.literal("move_to_project"),
      params: z.object({ projectName: literal }).strict(),
    })
    .strict(),
  z.object({ taskId, action: z.literal("complete") }).strict(),
]);
export type Action =
  "reschedule" | "set_priority" | "reword" | "apply_label" | "move_to_project" | "complete";
export type Diff = {
  action: Action;
  from: string | null;
  to: string;
  untrustedDestination?: string;
};
export function diff(
  t: Task,
  c: z.infer<typeof manual>,
  today: string,
  zone: string,
  projects: { name: string; id: string }[],
): Diff {
  const action = c.action;
  switch (c.action) {
    case "reschedule": {
      const to = c.params.dueDate;
      if (
        (t.due &&
          (t.due.is_recurring !== false ||
            t.due.timezone ||
            calendarDay(t.due.date, zone) !== t.due.date)) ||
        to < today ||
        (t.deadline && to > t.deadline.date)
      )
        throw Error("Protected date or deadline conflict");
      return { action, from: t.due?.date ?? null, to };
    }
    case "set_priority":
      return { action, from: String(t.priority), to: String(c.params.priority) };
    case "reword":
      if (!literal.safeParse(t.content).success || t.content.trim() !== t.content)
        throw Error("Original title too complex for inline confirmation");
      return { action, from: t.content, to: c.params.content };
    case "apply_label": {
      if (!t.labels || t.labels.includes(c.params.label))
        throw Error("Unknown labels or label already present");
      return { action, from: null, to: c.params.label };
    }
    case "move_to_project": {
      const matches = projects.filter(
        (p) => p.name.toLowerCase() === c.params.projectName.toLowerCase(),
      );
      if (matches.length !== 1 || t.parent_id)
        throw Error("Require one existing project and a top-level task");
      return {
        action,
        from: t.project_id,
        untrustedDestination: literal.parse(matches[0].name),
        to: taskId.parse(matches[0].id),
      };
    }
    case "complete":
      if (t.due && t.due.is_recurring !== false)
        throw Error("Cannot complete a recurring or uncertain task");
      return { action, from: "open", to: "complete" };
  }
}
export async function send(t: Task, e: Diff) {
  switch (e.action) {
    case "reschedule":
      return updateTask(t.id, { due_date: e.to });
    case "set_priority":
      return updateTask(t.id, { priority: Number(e.to) });
    case "apply_label":
      return updateTask(t.id, { labels: [...t.labels!, e.to] });
    case "reword":
      return updateTask(t.id, { content: e.to });
    case "move_to_project":
      return moveTask(t.id, e.to);
    case "complete":
      return closeTask(t.id);
  }
}
export function matches(t: Task, e: Diff) {
  if (t.is_deleted) return false;
  if (e.action === "complete") return t.checked || t.completed_at;
  if (t.checked || t.completed_at) return false;
  switch (e.action) {
    case "reschedule":
      return t.due?.date === e.to && t.due.is_recurring === false;
    case "set_priority":
      return t.priority === Number(e.to);
    case "reword":
      return t.content === e.to;
    case "move_to_project":
      return t.project_id === e.to;
    case "apply_label":
      return t.labels?.includes(e.to);
  }
}

export async function safeScope(task: Task, e: Diff, refresh = false) {
  if (e.action !== "complete" && e.action !== "move_to_project") return true;
  if (
    e.action === "move_to_project" &&
    refresh &&
    !(await getAllProjects()).some((p) => p.id === e.to && p.name === e.untrustedDestination)
  )
    return false;
  const children = await paginate("/tasks?parent_id=" + encodeURIComponent(task.id) + "&limit=200");
  return !children.length;
}
