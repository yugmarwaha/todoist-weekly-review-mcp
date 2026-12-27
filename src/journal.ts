import { createHash, randomUUID } from "node:crypto";
import * as fs from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Diff } from "./manual.js";
export const hash = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
const root = join(homedir(), ".config", "todoist-weekly-review", "reviews");
export const ttl = 30 * 60 * 1000;
export type Edit = Diff & {
  item: number;
  taskId: string;
  fingerprint: string;
  untrustedTitle: string;
};
export type Plan = {
  revision?: string;
  user: { id: string; zone: string };
  today: string;
  expires: number;
  edits: Edit[];
};
type Event = {
  status: "pending" | "sending" | "applied" | "matched" | "stale" | "limited";
  retryAt?: number;
};
// Publish only fully written records. A second process racing for the same
// sequence number cannot replace the winner, even across a stdio restart.
function publish(file: string, value: unknown) {
  const tmp = join(root, randomUUID());
  const fd = fs.openSync(tmp, "wx", 0o600);
  try {
    fs.writeFileSync(fd, JSON.stringify(value));
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  try {
    fs.linkSync(tmp, file);
  } finally {
    fs.unlinkSync(tmp);
  }
}
const latest = (user: Plan["user"]) => join(root, "latest-" + hash(user.id));
export function save(plan: Plan) {
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  for (const name of fs.readdirSync(root)) {
    if (!/^[a-f0-9]{64}(\.\d+\.\d+)?$/.test(name)) continue;
    try {
      const file = join(root, name);
      if (Date.now() - fs.statSync(file).mtimeMs > 7 * 86400000) fs.unlinkSync(file);
    } catch {
      /* concurrent cleanup */
    }
  }
  const key = hash(plan);
  if (!fs.existsSync(join(root, key))) publish(join(root, key), plan);
  const tmp = join(root, randomUUID());
  fs.writeFileSync(tmp, key, { mode: 0o600, flag: "wx" });
  fs.renameSync(tmp, latest(plan.user));
  return key;
}
export function load(key: string): Plan {
  const path = join(root, key);
  if (!fs.existsSync(path)) throw new Error("Unknown preview. Run review_week again.");
  const plan = JSON.parse(fs.readFileSync(path, "utf8"));
  if (hash(plan) !== key) throw new Error("Preview damaged. Run review_week again.");
  return plan;
}
export function journal(key: string, item: number) {
  let n = 0;
  let event: Event = { status: "pending" };
  const file = () => join(root, `${key}.${item}.${n}`);
  while (fs.existsSync(file())) {
    event = JSON.parse(fs.readFileSync(file(), "utf8"));
    n++;
  }
  return {
    event,
    append(next: Event) {
      publish(file(), next);
      n++;
    },
  };
}
export function status(key: string, plan: Plan) {
  return plan.edits.map(({ item, taskId, action, from, to }) => ({
    item,
    taskId,
    action,
    from,
    to,
    ...journal(key, item).event,
  }));
}

export function latestKey(user: Plan["user"]) {
  const path = latest(user);
  if (!fs.existsSync(path)) throw Error("No recent review. Run review_week.");
  const key = fs.readFileSync(path, "utf8");
  if (!/^[a-f0-9]{64}$/.test(key)) throw Error("Damaged review pointer");
  return key;
}
