
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const manifest = await readFile(new URL("docs/runtime-inputs.sha256", root), "utf8");
let failures = 0;
for (const line of manifest.trim().split(/\r?\n/)) {
  const [expected, path] = line.split("  ");
  const data = await readFile(new URL(path, root)).catch(error => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (data && createHash("sha256").update(data).digest("hex") === expected) continue;
  console.error(data ? "Hash mismatch: " + path : "Missing: " + path);
  failures += 1;
}
if (failures) {
  console.error("See docs/runtime-inputs.md for the authorized build inputs.");
  process.exitCode = 1;
} else {
  console.log("All qualified runtime input hashes match.");
}

