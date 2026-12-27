import { build } from "esbuild";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
const bundle = await build({
  entryPoints: ["demo/board.js"],
  bundle: true,
  write: false,
  minify: true,
  platform: "browser",
  target: "es2022",
});
const template = readFileSync("demo/index.html", "utf8");
mkdirSync("dist", { recursive: true });
writeFileSync(
  "dist/week.html",
  template.replace("/* BOARD */", () =>
    bundle.outputFiles[0].text.replaceAll("</script", "<\\/script"),
  ),
);
console.log("Offline demo · open", resolve("dist/week.html"));
