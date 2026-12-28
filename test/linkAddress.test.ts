import assert from "node:assert/strict";
import { test } from "node:test";
import { findLinks, parseLink } from "../src/linkAddress";

const ID = "11111111-1111-7111-8111-111111111111";

test("reads a link to a document", () => {
  assert.deepEqual(parseLink(`#lexful:system.document:${ID}`), { type: "system.document", id: ID });
});

test("ignores headings and anything that isn't quite a Lexful link", () => {
  for (const address of ["#network-setup", `#lexful:${ID}`, "#lexful:system.document:123", `#lexful:../x:${ID}`, `x#lexful:a:${ID}`]) {
    assert.equal(parseLink(address), undefined, address);
  }
});

test("finds where links are in the text", () => {
  const link = `#lexful:system.contact:${ID}`;
  const text = `- *See [A](${link}) and [B](${link})*`;
  const found = findLinks(text);

  assert.equal(found.length, 2);
  assert.deepEqual(found.map(({ start, end }) => text.slice(start, end)), [link, link]);
});
