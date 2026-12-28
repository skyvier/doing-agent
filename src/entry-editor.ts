import { readFileSync, writeFileSync } from "node:fs";

// Doing passes a temporary editor buffer, and applies the result itself.
const { oldTitle, newTitle } = JSON.parse(process.env.DOING_AGENT_EDIT ?? "");
const path = process.argv[2];
const [first, ...rest] = readFileSync(path, "utf8").split("\n");
const separator = first.indexOf(" | ");
if (separator < 0 || first.slice(separator + 3) !== oldTitle) {
  throw new Error("Doing selected an unexpected entry.");
}
const tags = oldTitle.match(/(?<!\S)@[\p{L}\p{N}_.-]+(?:\([^)]*\))?/gu) ?? [];
writeFileSync(path, [[first.slice(0, separator + 3) + newTitle, ...tags].join(" "), ...rest].join("\n"));
