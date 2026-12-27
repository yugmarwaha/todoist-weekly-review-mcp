import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { fixture } from "./fixture.mjs";

export async function harness(size, run) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "review-"));
  const file = path.join(home, "state.json");
  const read = () => JSON.parse(fs.readFileSync(file, "utf8"));
  const save = (state) => fs.writeFileSync(file, JSON.stringify(state));
  save(fixture(size));
  let client;
  const epoch = String(Date.now());
  const forms = [];
  let checked = [];
  async function restart(formsEnabled = true, advanceMs = 0) {
    await client?.close();
    client = new Client(
      { name: "offline-review", version: "1" },
      { capabilities: formsEnabled ? { elicitation: { form: {} } } : {} },
    );
    if (formsEnabled)
      client.setRequestHandler(ElicitRequestSchema, async ({ params }) => {
        forms.push(params.requestedSchema.properties);
        const selection = typeof checked === "function" ? await checked(forms.at(-1)) : checked;
        return {
          action: "accept",
          content: Object.fromEntries(
            Object.keys(forms.at(-1)).map((k) => [k, selection.includes(Number(k.slice(4)))]),
          ),
        };
      });
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: ["--import", "./scripts/fake.mjs", "plugin/server.cjs", "--live"],
        stderr: "pipe",
        env: {
          FAKE_EPOCH: String(Number(epoch) - advanceMs),
          HOME: home,
          USERPROFILE: home,
          FAKE_STATE: file,
          TODOIST_API_TOKEN: "synthetic",
        },
      }),
    );
  }
  async function call(name, args = {}, error = false, measure) {
    const response = await client.callTool({ name, arguments: args });
    const text = response.content[0].text;
    measure?.(Buffer.byteLength(text));
    if (Boolean(response.isError) !== (typeof error === "function" ? error() : error))
      throw Error(name + " unexpected result " + text.slice(0, 300));
    try {
      return JSON.parse(text);
    } catch {
      if (error) return text;
      throw Error("Invalid response");
    }
  }
  try {
    await restart();
    await run({
      read,
      save,
      restart,
      forms,
      call,
      prompt: (fn) => {
        checked = fn;
      },
      approve: (...items) => {
        checked = items;
      },
    });
  } finally {
    await client?.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
}
