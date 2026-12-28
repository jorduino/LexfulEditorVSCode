import assert from "node:assert/strict";
import { test } from "node:test";
import { changedLines, findErrors, fixAll, fixOne } from "../src/fixMarkdown";

const RULES = { default: true, MD012: false, MD013: false, MD041: false, MD047: false };

const crowded = "\n## Connection\n**Type:** Fiber  \n**Provider:** Example ISP  \n**Primary:** Yes\n\n## Speed\n**Upload:** 100 Mbps\n";
const spaced = "\n## Connection\n\n**Type:** Fiber  \n**Provider:** Example ISP  \n**Primary:** Yes\n\n## Speed\n\n**Upload:** 100 Mbps\n";

test("adds the blank lines headings need, and keeps line breaks made with two spaces", () => {
  assert.equal(fixAll(crowded, RULES), spaced);
  assert.deepEqual(findErrors(spaced, RULES), []);
});

test("can fix one problem at a time", () => {
  const [first] = findErrors(crowded, RULES);
  assert.ok(first);
  assert.equal(findErrors(fixOne(crowded, first), RULES).length, 1);
});

test("can fix a single rule and leave the others", () => {
  const text = "# T\ntext\n\n#Bad\n";
  assert.equal(fixAll(text, RULES, "MD022"), "# T\n\ntext\n\n#Bad\n");
});

test("leaves rules alone when they're turned off", () => {
  assert.equal(fixAll("# T\n\n\n\ntext", RULES), "# T\n\n\n\ntext");
});

test("doesn't touch code blocks or encoded characters", () => {
  const text = "# T\n\n```sh\n#comment\ncat a > b   \n```\n\na &gt; b\n\n&nbsp;";
  assert.equal(fixAll(text, RULES), text);
});

test("finds the smallest block of changed lines", () => {
  assert.deepEqual(changedLines(["a", "b", "c"], ["a", "x", "b", "c"]), { start: 1, end: 1, lines: ["x"] });
  assert.deepEqual(changedLines(["a", "a"], ["a", "a", "a"]), { start: 2, end: 2, lines: ["a"] });
  assert.deepEqual(changedLines(["a", "b"], ["a"]), { start: 1, end: 2, lines: [] });
});
