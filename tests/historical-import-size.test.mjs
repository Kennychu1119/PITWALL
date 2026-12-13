import assert from "node:assert/strict";
import test from "node:test";
import { assertImportSize } from "../src/simulation/persistence/import-size.ts";

test("historical imports enforce UTF-8 limits, including multibyte clipboard text", () => {
  const message = "Import exceeds size limit";
  assert.doesNotThrow(() => assertImportSize("é🏁", 6, message));
  assert.throws(() => assertImportSize("é🏁", 5, message), { message });
  assert.throws(() => assertImportSize("abcdef", 5, message), { message });
});

test("historical file limits are checked without reading file contents", () => {
  class UnreadFile extends Blob {
    text() { throw new Error("File body must not be read"); }
  }
  const file = new UnreadFile(["é🏁"]);
  assert.doesNotThrow(() => assertImportSize(file, 6, "File too large"));
  assert.throws(() => assertImportSize(file, 5, "File too large"), /File too large/);
});
