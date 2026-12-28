import assert from "node:assert/strict";
import { test } from "node:test";
import { CheckSummary } from "../src/checkSummary";

test("adds up problems and lists the most common rules first", () => {
  const summary = new CheckSummary();
  summary.add(["MD045", "MD001", "MD045"]);
  summary.add([]);
  summary.add(["MD045", "MD009", "MD022"]);

  assert.equal(String(summary), "6 problems in 2 of 3 documents. Most common: MD045 (3), MD001 (1), MD009 (1).");
  assert.equal(summary.byRule.length, 4);
});

test("says so when there's nothing wrong", () => {
  const summary = new CheckSummary();
  summary.add([]);

  assert.equal(String(summary), "No problems in 1 document.");
});
