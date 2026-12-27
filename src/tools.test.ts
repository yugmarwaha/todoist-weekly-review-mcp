import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { mapOverdueTask, mapStaleTask, isStale, GetStaleTasksInputShape } from "./tools.js";
import { manual as ChangeItemSchema, diff, send } from "./manual.js";
import { Task } from "./week.js";
import type { TodoistTask } from "./todoist.js";
import { paginate } from "./todoist.js";

// ---------------------------------------------------------------------------
// mapOverdueTask: Todoist task -> tool output mapping
// ---------------------------------------------------------------------------

function makeTask(overrides: Partial<TodoistTask> = {}): TodoistTask {
  return {
    id: "123",
    content: "Do the thing",
    project_id: "p1",
    priority: 4,
    due: { date: "2026-07-01" },
    ...overrides,
  };
}

test("mapOverdueTask includes timesRescheduled when postponed_count is present", () => {
  const task = makeTask({ postponed_count: 3 });
  const out = mapOverdueTask(
    task,
    new Map([["p1", "Work"]]),
    "UTC",
    new Date("2026-07-05T00:00:00Z"),
  );
  assert.equal(out.timesRescheduled, 3);
  assert.equal(out.daysOverdue, 4);
  assert.equal(out.projectName, "Work");
  assert.equal(out.projectId, "p1");
  assert.equal(out.priority, 4);
  assert.equal(out.dueDate, "2026-07-01");
  assert.equal(out.isRecurring, false);
});

test("mapOverdueTask omits timesRescheduled entirely when postponed_count is absent", () => {
  const task = makeTask(); // no postponed_count
  const out = mapOverdueTask(
    task,
    new Map([["p1", "Work"]]),
    "UTC",
    new Date("2026-07-05T00:00:00Z"),
  );
  assert.equal("timesRescheduled" in out, false);
  assert.equal(out.isRecurring, false);
});

test("mapOverdueTask handles a datetime due.date by taking the calendar date", () => {
  const task = makeTask({ due: { date: "2026-07-01T14:00:00Z" } });
  const out = mapOverdueTask(
    task,
    new Map([["p1", "Work"]]),
    "UTC",
    new Date("2026-07-05T00:00:00Z"),
  );
  assert.equal(out.dueDate, "2026-07-01");
  assert.equal(out.isRecurring, false);
});

test("mapOverdueTask falls back to a placeholder projectName when the id isn't in the map", () => {
  const task = makeTask({ project_id: "unknown" });
  const out = mapOverdueTask(
    task,
    new Map([["p1", "Work"]]),
    "UTC",
    new Date("2026-07-05T00:00:00Z"),
  );
  assert.equal(out.projectName, "(unknown project)");
  assert.equal(out.isRecurring, false);
});

test("mapOverdueTask throws if the task has no due date", () => {
  const task = makeTask({ due: null });
  assert.throws(() => mapOverdueTask(task, new Map(), "UTC"));
});

test("mapOverdueTask sets isRecurring true when due.is_recurring is true", () => {
  const task = makeTask({ due: { date: "2026-07-01", is_recurring: true } });
  const out = mapOverdueTask(
    task,
    new Map([["p1", "Work"]]),
    "UTC",
    new Date("2026-07-05T00:00:00Z"),
  );
  assert.equal(out.isRecurring, true);
});

test("mapOverdueTask sets isRecurring false when due.is_recurring is absent", () => {
  const task = makeTask({ due: { date: "2026-07-01" } });
  const out = mapOverdueTask(
    task,
    new Map([["p1", "Work"]]),
    "UTC",
    new Date("2026-07-05T00:00:00Z"),
  );
  assert.equal(out.isRecurring, false);
});

// ---------------------------------------------------------------------------
// isStale / mapStaleTask: get_stale_tasks pure logic
// ---------------------------------------------------------------------------

test("isStale: fresh task (updated recently) is not stale", () => {
  const task = makeTask({ updated_at: "2026-07-04T00:00:00Z" });
  assert.equal(isStale(task, 60, "UTC", new Date("2026-07-05T00:00:00Z")), false);
});

test("isStale: old updated_at is stale", () => {
  const task = makeTask({ updated_at: "2026-01-01T00:00:00Z" });
  assert.equal(isStale(task, 60, "UTC", new Date("2026-07-05T00:00:00Z")), true);
});

test("isStale: updated_at missing but old added_at is stale", () => {
  const task = makeTask({ updated_at: undefined, added_at: "2026-01-01T00:00:00Z" });
  assert.equal(isStale(task, 60, "UTC", new Date("2026-07-05T00:00:00Z")), true);
});

test("isStale: both updated_at and added_at missing is NOT stale (no evidence)", () => {
  const task = makeTask({ updated_at: undefined, added_at: undefined });
  assert.equal(isStale(task, 60, "UTC", new Date("2026-07-05T00:00:00Z")), false);
});

test("isStale: a checked (completed) task is never stale", () => {
  const task = makeTask({ checked: true, updated_at: "2026-01-01T00:00:00Z" });
  assert.equal(isStale(task, 60, "UTC", new Date("2026-07-05T00:00:00Z")), false);
});

test("isStale: exactly at the threshold counts as stale (>=)", () => {
  // 60 days before 2026-07-05 is 2026-05-06.
  const task = makeTask({ updated_at: "2026-05-06T00:00:00Z" });
  assert.equal(isStale(task, 60, "UTC", new Date("2026-07-05T00:00:00Z")), true);
});

test("mapStaleTask: full mapping with due date, recurrence, and postponed_count", () => {
  const task = makeTask({
    added_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-05-01T00:00:00Z",
    due: { date: "2026-08-01", is_recurring: true },
    postponed_count: 2,
  });
  const out = mapStaleTask(
    task,
    new Map([["p1", "Work"]]),
    "UTC",
    new Date("2026-07-05T00:00:00Z"),
  );
  assert.equal(out.id, "123");
  assert.equal(out.content, "Do the thing");
  assert.equal(out.projectId, "p1");
  assert.equal(out.projectName, "Work");
  assert.equal(out.priority, 4);
  assert.equal(out.createdAt, "2026-01-01");
  assert.equal(out.lastActivityAt, "2026-05-01");
  assert.equal(out.dueDate, "2026-08-01");
  assert.equal(out.isRecurring, true);
  assert.equal(out.timesRescheduled, 2);
  assert.equal(typeof out.ageDays, "number");
  assert.equal(typeof out.daysSinceActivity, "number");
});

test("mapStaleTask: lastActivityAt falls back to added_at when updated_at is absent", () => {
  const task = makeTask({ added_at: "2026-01-01T00:00:00Z", updated_at: undefined });
  const out = mapStaleTask(
    task,
    new Map([["p1", "Work"]]),
    "UTC",
    new Date("2026-07-05T00:00:00Z"),
  );
  assert.equal(out.lastActivityAt, "2026-01-01");
  assert.equal(out.createdAt, "2026-01-01");
});

test("mapStaleTask: omits dueDate/isRecurring when the task has no due", () => {
  const task = makeTask({
    due: null,
    added_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-05-01T00:00:00Z",
  });
  const out = mapStaleTask(
    task,
    new Map([["p1", "Work"]]),
    "UTC",
    new Date("2026-07-05T00:00:00Z"),
  );
  assert.equal("dueDate" in out, false);
  assert.equal("isRecurring" in out, false);
});

test("mapStaleTask: omits timesRescheduled when postponed_count is absent", () => {
  const task = makeTask({ added_at: "2026-01-01T00:00:00Z", updated_at: "2026-05-01T00:00:00Z" });
  const out = mapStaleTask(
    task,
    new Map([["p1", "Work"]]),
    "UTC",
    new Date("2026-07-05T00:00:00Z"),
  );
  assert.equal("timesRescheduled" in out, false);
});

test("mapStaleTask: falls back to placeholder projectName when the id isn't in the map", () => {
  const task = makeTask({
    project_id: "unknown",
    added_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-05-01T00:00:00Z",
  });
  const out = mapStaleTask(
    task,
    new Map([["p1", "Work"]]),
    "UTC",
    new Date("2026-07-05T00:00:00Z"),
  );
  assert.equal(out.projectName, "(unknown project)");
});

// ---------------------------------------------------------------------------
// get_stale_tasks input schema
// ---------------------------------------------------------------------------

const GetStaleTasksSchema = z.object(GetStaleTasksInputShape);

test("get_stale_tasks: minDaysSinceUpdate is optional", () => {
  assert.equal(GetStaleTasksSchema.safeParse({}).success, true);
});

test("get_stale_tasks: minDaysSinceUpdate must be a positive integer", () => {
  assert.equal(GetStaleTasksSchema.safeParse({ minDaysSinceUpdate: 60 }).success, true);
  assert.equal(GetStaleTasksSchema.safeParse({ minDaysSinceUpdate: 0 }).success, false);
  assert.equal(GetStaleTasksSchema.safeParse({ minDaysSinceUpdate: -5 }).success, false);
  assert.equal(GetStaleTasksSchema.safeParse({ minDaysSinceUpdate: 1.5 }).success, false);
  assert.equal(GetStaleTasksSchema.safeParse({ minDaysSinceUpdate: 3651 }).success, false);
});

// ---------------------------------------------------------------------------
// apply_changes input validation (discriminated union)
// ---------------------------------------------------------------------------

const ChangesArraySchema = z.array(ChangeItemSchema);

test("valid reschedule with dueDate parses", () => {
  const result = ChangesArraySchema.safeParse([
    { taskId: "1", action: "reschedule", params: { dueDate: "2026-07-10" } },
  ]);
  assert.equal(result.success, true);
});

test("relative dueString cannot bind an exact date", () => {
  const result = ChangesArraySchema.safeParse([
    { taskId: "1", action: "reschedule", params: { dueString: "next monday" } },
  ]);
  assert.equal(result.success, false);
});

test("reschedule with neither dueDate nor dueString is rejected", () => {
  const result = ChangesArraySchema.safeParse([{ taskId: "1", action: "reschedule", params: {} }]);
  assert.equal(result.success, false);
});

test("set_priority requires an integer 1-4", () => {
  assert.equal(
    ChangesArraySchema.safeParse([{ taskId: "1", action: "set_priority", params: { priority: 4 } }])
      .success,
    true,
  );
  assert.equal(
    ChangesArraySchema.safeParse([{ taskId: "1", action: "set_priority", params: { priority: 5 } }])
      .success,
    false,
  );
  assert.equal(
    ChangesArraySchema.safeParse([{ taskId: "1", action: "set_priority", params: { priority: 0 } }])
      .success,
    false,
  );
});

test("move_to_project requires projectName", () => {
  assert.equal(
    ChangesArraySchema.safeParse([{ taskId: "1", action: "move_to_project", params: {} }]).success,
    false,
  );
  assert.equal(
    ChangesArraySchema.safeParse([
      { taskId: "1", action: "move_to_project", params: { projectName: "Someday/Maybe" } },
    ]).success,
    true,
  );
});

test("reword requires non-empty content", () => {
  assert.equal(
    ChangesArraySchema.safeParse([{ taskId: "1", action: "reword", params: { content: "" } }])
      .success,
    false,
  );
  assert.equal(
    ChangesArraySchema.safeParse([
      { taskId: "1", action: "reword", params: { content: "New text" } },
    ]).success,
    true,
  );
});

test("complete takes no params", () => {
  assert.equal(ChangesArraySchema.safeParse([{ taskId: "1", action: "complete" }]).success, true);
});

test("apply_label requires a label", () => {
  assert.equal(
    ChangesArraySchema.safeParse([{ taskId: "1", action: "apply_label", params: {} }]).success,
    false,
  );
  assert.equal(
    ChangesArraySchema.safeParse([
      { taskId: "1", action: "apply_label", params: { label: "waiting" } },
    ]).success,
    true,
  );
});

test("unknown action is rejected", () => {
  const result = ChangesArraySchema.safeParse([{ taskId: "1", action: "delete" }]);
  assert.equal(result.success, false);
});

test("split is rejected even with valid subtasks because it requires multiple writes", () => {
  assert.equal(
    ChangesArraySchema.safeParse([
      { taskId: "1", action: "split", params: { subtasks: ["Book flights", "Book hotel"] } },
    ]).success,
    false,
  );
});
for (const [name, params] of Object.entries({
  "impossible date": { dueDate: "2026-02-30" },
  "ambiguous date": { dueDate: "2026-03-10", dueString: "tomorrow" },
  "extra fields": { dueDate: "2026-03-10", priority: 4 },
}))
  test("reschedule refuses " + name, () => {
    assert.equal(
      ChangeItemSchema.safeParse({ taskId: "1", action: "reschedule", params }).success,
      false,
    );
  });

test("one bad item rejects the whole batch (documented discriminated-union behavior)", () => {
  const result = ChangesArraySchema.safeParse([
    { taskId: "1", action: "complete" },
    { taskId: "2", action: "reschedule", params: {} }, // invalid: neither dueDate nor dueString
  ]);
  assert.equal(result.success, false);
});

// ---------------------------------------------------------------------------
// send: mocked fetch, zero live API calls
// ---------------------------------------------------------------------------

type MockResponse = { status: number; body?: unknown };

function installFetchMock(responses: MockResponse[]) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  let i = 0;
  const original = globalThis.fetch;
  // @ts-expect-error test override
  globalThis.fetch = async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    if (i >= responses.length) {
      throw new Error(`Unexpected extra fetch call #${i + 1} to ${url}`);
    }
    const { status, body } = responses[i++];
    return {
      ok: status >= 200 && status < 300,
      status,
      text: async () => (body === undefined ? "" : JSON.stringify(body)),
    } as Response;
  };
  return { calls, restore: () => (globalThis.fetch = original) };
}

before(() => {
  process.env.TODOIST_API_TOKEN = "test-token";
});

const current = Task.parse(
  makeTask({ labels: ["work"], due: { date: "2026-07-01", is_recurring: false } }),
);
for (const [action, params, path, body] of [
  ["reschedule", { dueDate: "2026-07-10" }, "/tasks/123", { due_date: "2026-07-10" }],
  ["complete", undefined, "/tasks/123/close", undefined],
  ["move_to_project", { projectName: "archive" }, "/tasks/123/move", { project_id: "target" }],
  ["apply_label", { label: "waiting" }, "/tasks/123", { labels: ["work", "waiting"] }],
  ["set_priority", { priority: 2 }, "/tasks/123", { priority: 2 }],
  ["reword", { content: "Book train" }, "/tasks/123", { content: "Book train" }],
] as const)
  test("single POST contract for " + action, async () => {
    const mock = installFetchMock([{ status: 204 }]);
    try {
      const c = ChangeItemSchema.parse({
        taskId: current.id,
        action,
        ...(params ? { params } : {}),
      });
      const edit = diff(current, c, "2026-07-02", "UTC", [{ id: "target", name: "Archive" }]);
      await send(current, edit);
      assert.equal(mock.calls.length, 1);
      assert.equal(mock.calls[0].url, "https://api.todoist.com/api/v1" + path);
      assert.equal(mock.calls[0].init?.method, "POST");
      assert.equal(mock.calls[0].init?.body, JSON.stringify(body));
    } finally {
      mock.restore();
    }
  });

test("ambiguous and absent destinations never create a project", () => {
  const c = ChangeItemSchema.parse({
    taskId: "123",
    action: "move_to_project",
    params: { projectName: "Archive" },
  });
  for (const projects of [
    [],
    [
      { id: "a", name: "archive" },
      { id: "b", name: "Archive" },
    ],
  ])
    assert.throws(() => diff(current, c, "2026-07-02", "UTC", projects));
});
test("write errors surface without task or response text", async () => {
  const mock = installFetchMock([{ status: 500, body: "private" }]);
  try {
    await assert.rejects(
      send(current, { action: "complete", from: "open", to: "complete" }),
      /^Error: Todoist API error 500$/,
    );
  } finally {
    mock.restore();
  }
});

// ---------------------------------------------------------------------------
// paginate: cursor following, MAX_PAGES limit, repeated cursor detection
// ---------------------------------------------------------------------------

test("paginate follows next_cursor across 2 pages and concatenates results", async () => {
  const mock = installFetchMock([
    {
      status: 200,
      body: {
        results: [
          { id: "1", name: "First" },
          { id: "2", name: "Second" },
        ],
        next_cursor: "page2cursor",
      },
    },
    {
      status: 200,
      body: { results: [{ id: "3", name: "Third" }], next_cursor: null },
    },
  ]);
  try {
    const items = (await paginate("/projects?limit=200")) as Array<{ id: string; name: string }>;
    assert.equal(items.length, 3);
    assert.equal(items[0].id, "1");
    assert.equal(items[1].id, "2");
    assert.equal(items[2].id, "3");
  } finally {
    mock.restore();
  }
});

test("paginate throws when the API returns the same next_cursor twice", async () => {
  const mock = installFetchMock([
    {
      status: 200,
      body: { results: [{ id: "1", name: "First" }], next_cursor: "samecursor" },
    },
    {
      status: 200,
      body: { results: [{ id: "2", name: "Second" }], next_cursor: "samecursor" },
    },
  ]);
  try {
    await assert.rejects(
      () => paginate("/projects?limit=200"),
      (err: Error) => err.message.includes("did not advance (repeated cursor)"),
    );
  } finally {
    mock.restore();
  }
});

test("paginate throws after exceeding 100 pages", async () => {
  const responses: Array<{ status: number; body: unknown }> = [];
  // Create 101 responses, each with an incrementing cursor
  for (let i = 0; i < 101; i++) {
    responses.push({
      status: 200,
      body: {
        results: [{ id: String(i), name: `Item ${i}` }],
        next_cursor: `cursor${i + 1}`,
      },
    });
  }
  const mock = installFetchMock(responses);
  try {
    await assert.rejects(
      () => paginate("/projects?limit=200"),
      (err: Error) => err.message.includes("exceeded 100 pages"),
    );
  } finally {
    mock.restore();
  }
});

after(() => {
  delete process.env.TODOIST_API_TOKEN;
});
