// Loaded only by the offline stdio harness. No network passthrough.
import fs from "node:fs";
import { instant } from "./fixture.mjs";
const file = process.env.FAKE_STATE;
if (!file || process.env.TODOIST_API_TOKEN !== "synthetic") throw Error("Missing fake state");
const RealDate = Date;
const offset = Date.parse(instant) - Number(process.env.FAKE_EPOCH);
globalThis.Date = class extends RealDate {
  constructor(...args) {
    super(...(args.length ? args : [RealDate.now() + offset]));
  }
  static now() {
    return RealDate.now() + offset;
  }
};
globalThis.fetch = async (url, init) => {
  const { origin, pathname, searchParams: q } = new URL(url);
  if (
    origin !== "https://api.todoist.com" ||
    !pathname.startsWith("/api/v1/") ||
    init.headers.Authorization !== "Bearer synthetic"
  )
    throw Error("Outside fixture");
  const path = pathname.slice(7);
  const state = JSON.parse(fs.readFileSync(file, "utf8"));
  const save = () => fs.writeFileSync(file, JSON.stringify(state));
  state.calls.push(init.method + " " + path);
  save();
  const reply = (body, status = 200, headers = {}) =>
    new Response(JSON.stringify(body), { status, headers });
  if (state.fault === "auth") return reply({}, 401);
  if (path === "/user") return reply(state.user);
  if (["/projects", "/tasks", "/tasks/filter"].includes(path)) {
    const list =
      path === "/projects"
        ? state.projects
        : path === "/tasks"
          ? state.tasks.filter((t) => !q.has("parent_id") || t.parent_id === q.get("parent_id"))
          : state.tasks.filter((t) => t.due && t.due.date < "2026-03-09");
    const start = Number(q.get("cursor")?.split(":")[1] ?? 0);
    const limit = Number(q.get("limit"));
    if (!limit || limit > 200 || (path === "/tasks/filter" && q.get("query") !== "overdue"))
      return reply({}, 400);
    return reply({
      results: list.slice(start, start + limit),
      next_cursor: start + limit < list.length ? "page:" + (start + limit) : null,
    });
  }
  const [, resource, id, operation] = path.split("/");
  const task = resource === "tasks" && state.tasks.find((t) => id === t.id);
  if (!task) return reply({}, 404);
  if (init.method === "GET") return reply(task);
  const body = JSON.parse(init.body ?? "{}");
  if (operation === "close") task.checked = true;
  else if (operation === "move") task.project_id = body.project_id;
  else if (["priority", "content", "labels"].includes(Object.keys(body)[0]))
    Object.assign(task, body);
  if (operation || !("due_date" in body)) {
    state.posts.push({ task: task.id, operation, ...body });
    save();
    return operation === "close" ? new Response(null, { status: 204 }) : reply(task);
  }
  if (
    init.method !== "POST" ||
    Object.keys(body).join() !== "due_date" ||
    !/^\d{4}-\d\d-\d\d$/.test(body.due_date)
  )
    return reply({}, 400);
  const fault = state.fault;
  if (fault && fault.at === state.posts.length + 1) {
    state.fault = null;
    save();
    if (fault.kind === "rate")
      return reply({ error_extra: { retry_after: 1 } }, 429, { "Retry-After": "1" });
    if (fault.kind === "before") throw Error("Disconnected");
  }
  state.posts.push({ task: task.id, ...body });
  task.due = { date: body.due_date, is_recurring: false };
  task.updated_at = new Date().toISOString();
  save();
  if (fault?.kind === "crash" && fault.at === state.posts.length) process.exit(86);
  if (fault?.kind === "after" && fault.at === state.posts.length)
    throw Error("Lost acknowledgement");
  return reply(task);
};
