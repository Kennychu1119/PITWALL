import { cp, mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const expectedNode = (await readFile(join(root, ".node-version"), "utf8")).trim();
if (process.versions.node !== expectedNode) {
  throw new Error(`Use Node.js ${expectedNode} to package this release (found ${process.versions.node})`);
}

const argument = process.argv[2];
if (!argument) throw new Error("Pass a new output directory outside the project");
const output = resolve(argument);
const relation = relative(root, output);
if (!isAbsolute(relation) && relation !== ".." && !relation.startsWith(".." + sep)) {
  throw new Error("The release directory must be outside the project");
}

const build = join(root, ".next");
const standalone = join(build, "standalone");
const circuits = ["monza", "silverstone", "suzuka"];
const fixtures = ["0", "4", "6", "endurance"];
const publicDirectories = ["branding", "data-licenses", "garage", "landing"];
const layouts = circuits.map(circuit => `qa/phase-5d2b1/geometry/${circuit}.json`);
const setups = fixtures.map(fixture => `qa/phase-5d2i/race-${fixture}.json`);

// Package only runtime directories. Keep Next's standalone configuration and
// traced modules, and add the assets omitted by standalone output.
const options = {
  recursive: true,
  dereference: true,
  filter(path) {
    return !/(?:^|[\\/])(?:\.env[^\\/]*|\.git|\.npm-cache|qa|local-data|artifacts)(?:[\\/]|$)|\.(?:log|map|tsbuildinfo)$|\.nft\.json$/i.test(path);
  },
};
await stat(join(standalone, "server.js"));
await mkdir(output);
for (const name of ["server.js", "package.json", "node_modules", ".next"]) {
  await cp(join(standalone, name), join(output, name), options);
}
await cp(join(build, "static"), join(output, ".next", "static"), options);
for (const name of publicDirectories) {
  await cp(join(root, "public", name), join(output, "public", name), options);
}

// These are production inputs historically stored alongside QA evidence.
// Copy only geometry and the setup portion of each pinned race fixture.
for (const file of layouts) {
  await mkdir(dirname(join(output, file)), { recursive: true });
  await cp(join(root, file), join(output, file));
}
for (const file of setups) {
  const { setup } = JSON.parse(await readFile(join(root, file), "utf8"));
  if (!setup || typeof setup !== "object") throw new Error(`Missing race setup in ${file}`);
  await mkdir(dirname(join(output, file)), { recursive: true });
  await writeFile(join(output, file), JSON.stringify({ setup }) + "\n");
}

const total = { files: 0, bytes: 0 };
for (const entry of await readdir(output, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile()) continue;
  total.files++;
  total.bytes += (await stat(join(entry.parentPath, entry.name))).size;
}
console.log(JSON.stringify({
  node: process.version,
  target: `${process.platform}-${process.arch}`,
  buildId: (await readFile(join(output, ".next", "BUILD_ID"), "utf8")).trim(),
  ...total,
  output,
}, null, 2));
