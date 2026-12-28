import assert from "node:assert/strict";
import { test } from "node:test";
import { checkSave } from "../src/saveCheck";

const original = "Gateway: 10.0.0.1";
const untouched = { opened: original, current: original, seenByVSCode: original };

test("saves when nobody else changed the document", () => {
  assert.equal(checkSave({ ...untouched, next: "Gateway: 10.0.0.9" }), "save");
});

test("skips the request when Lexful already has this text", () => {
  assert.equal(checkSave({ ...untouched, next: original }), "already-saved");
});

test("asks when someone else's edit left the size the same", () => {
  const current = "Gateway: 10.0.0.2";
  assert.equal(checkSave({ opened: original, current, seenByVSCode: current, next: "My edit" }), "confirm-overwrite");
});

test("doesn't ask again when VS Code already warned about a change in size", () => {
  const current = "Gateway: 10.0.0.254";
  assert.equal(checkSave({ opened: original, current, seenByVSCode: current, next: "My edit" }), "save");
});

test("asks when the document changed after VS Code looked", () => {
  const current = "Gateway: 10.0.0.254";
  assert.equal(checkSave({ opened: original, current, seenByVSCode: original, next: "My edit" }), "confirm-overwrite");
});

test("asks when we don't know what the document looked like before", () => {
  assert.equal(checkSave({ ...untouched, opened: undefined, next: "My edit" }), "confirm-overwrite");
});

test("asks before emptying a document", () => {
  assert.equal(checkSave({ ...untouched, next: " \n" }), "confirm-empty");
});

test("ignores a difference in line endings only", () => {
  const current = "a\r\nb";
  assert.equal(checkSave({ opened: "a\nb", current, seenByVSCode: current, next: "a\nb\nc" }), "save");
});
