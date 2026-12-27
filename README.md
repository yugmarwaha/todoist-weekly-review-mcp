# Todoist Weekly Review MCP

Review last week’s commitments and plan the next seven days around your calendar and past workload. The MCP server and Claude Code plugin default to **offline, read-only mode** with synthetic data.

![Weekly review showing Monday 30 minutes over budget](docs/screenshots/weekly-overview.jpg)

<details>
<summary>See Monday drop from 150 to 90 minutes</summary>

The pitch fits Tuesday morning. Wednesday’s longest gap is 30 minutes, so filing receipts moves to Thursday.

![Revised plan with the pitch and receipts selected and all seven days within budget](docs/screenshots/revised-plan.jpg)

</details>

## Try it

Use Node 20.20.2 or 22.12+. No Todoist token required.

```sh
npm ci
npm run demo -- --interactive
```

For the visual demo, run `npm run board` and open `dist/week.html`.

## Connect an MCP client

Run `node plugin/server.cjs --offline` from the repository root. To use your own data, append the path to a [snapshot JSON file](src/sample.json). Your MCP client can see the results.

- `weekly_retrospective` compares the last two weeks and flags unfinished commitments.
- `review_week` proposes dates and uninterrupted time slots.
- `inspect_week` shows how selected changes affect daily workloads.

[Demo and benchmarks](DEMO.md) · [Snapshot format and limitations](ARCHITECTURE.md) · [MIT license](LICENSE)
