import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import assert from "node:assert/strict";

export async function offlineClient(run, args = []) {
  const client = new Client({ name: "offline-demo", version: "0.5.0" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ["plugin/server.cjs", ...args],
    stderr: "pipe",
    env: {},
  });
  try {
    await client.connect(transport);
    const names = (await client.listTools()).tools.map((t) => t.name).sort();
    assert.deepEqual(names, ["inspect_week", "review_week", "weekly_retrospective"]);
    async function call(name, input = {}, expectError = false) {
      const reply = await client.callTool({ name, arguments: input });
      assert.equal(Boolean(reply.isError), expectError, reply.content[0].text.slice(0, 120));
      if (expectError) return reply.content[0].text;
      const data = JSON.parse(reply.content[0].text);
      assert.equal(data.offline, true);
      return data;
    }
    await run(call, client);
  } finally {
    await client.close();
  }
}
