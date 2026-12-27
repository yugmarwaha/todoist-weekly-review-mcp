import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

// Exercise the actual self-contained bundle with a tiny DOM test double.
// This verifies event wiring and text output, not browser rendering.
test("offline board simulates choices, revises dates and clears changed selections", () => {
  const html = readFileSync("dist/week.html", "utf8");
  const code = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  assert.ok(html.includes("connect-src 'none'"));
  class Element {
    children = [];
    style = {};
    classList = { toggle() {} };
    setAttribute() {}
    append(...nodes) {
      this.children.push(...nodes);
    }
    replaceChildren(...nodes) {
      this.children = nodes;
    }
    add(option) {
      this.append(option);
    }
    focus() {}
    showModal() {
      this.open = true;
    }
    close() {
      this.open = false;
    }
  }
  const nodes = new Map([...html.matchAll(/ id="([^"]+)"/g)].map((m) => [m[1], new Element()]));
  function get(id) {
    if (nodes.has(id)) return nodes.get(id);
    return nodes
      .get("tasks")
      .children.map((r) => r.children[0])
      .find((c) => c.id === id);
  }
  runInNewContext(code, {
    document: { getElementById: get, createElement: () => new Element() },
    Option: Element,
  });
  assert.equal(get("week").children.length, 7);
  assert.equal(get("tasks").children.length, 4);
  assert.match(get("summary").textContent, /30 min over/);
  get("toggle").onclick();
  assert.match(get("summary").textContent, /Every day fits/);
  get("short").onclick();
  assert.equal(get("preview").textContent, "Review 3 selected");
  assert.equal(get("item4").checked, false);
  assert.equal(get("metrics").children[0].children[0].textContent, 10);
  assert.match(get("why").textContent, /longest gap 30/);
  get("item2").checked = false;
  get("item2").onchange();
  get("item3").checked = true;
  get("item3").onchange();
  get("preview").onclick();
  assert.ok(get("receipt").open);
  assert.equal(get("details").children.length, 2);
  assert.match(get("details").children[1].textContent, /File receipts.*Mar 12/);
  get("close").onclick();
  const lock = get("tasks").children[2].children[2].children[0];
  lock.value = "2026-03-13";
  lock.onchange();
  assert.equal(get("preview").textContent, "Review 1 selected");
  assert.match(get("tasks").children[0].children[1].children[1].textContent, /Mar 13/);
  get("reset").onclick();
  assert.equal(get("preview").disabled, true);
  get("calendar").checked = false;
  get("calendar").onchange();
  assert.match(get("why").textContent, /75 min usable/);
  get("history").checked = false;
  get("history").onchange();
  assert.match(get("why").textContent, /120 min usable/);
  get("reset").onclick();
  assert.match(get("why").textContent, /60 min usable/);
});
