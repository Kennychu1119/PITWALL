import { readFile, readdir, writeFile } from "node:fs/promises";

// Netlify builds use a disposable checkout. Preserve the development fixtures.
if (process.env.NETLIFY !== "true") {
  throw new Error("Run this step only in a disposable Netlify build checkout.");
}

const rootEntries = await readdir(new URL("../", import.meta.url));
if (rootEntries.some((name) => /^\.env(?:\.|$)/i.test(name) && name !== ".env.example")) {
  throw new Error("Use Netlify environment settings instead of shipping a dotenv file.");
}

for (const fixture of ["0", "4", "6", "endurance"]) {
  const file = new URL(`../qa/phase-5d2i/race-${fixture}.json`, import.meta.url);
  const { setup } = JSON.parse(await readFile(file, "utf8"));
  if (!setup || typeof setup !== "object" || Array.isArray(setup)) {
    throw new Error(`Missing race setup in ${file.pathname}`);
  }
  await writeFile(file, JSON.stringify({ setup }) + "\n");
}
