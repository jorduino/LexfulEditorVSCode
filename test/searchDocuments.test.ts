import assert from "node:assert/strict";
import { test } from "node:test";
import { searchDocuments } from "../src/searchDocuments";
import type { DocumentSummary } from "../src/types";

const documents = [
  ["VPN setup", "Acme Rockets"],
  ["Office VPN", "Umbrella Bakery"],
  ["Step 10", "Acme Rockets"],
  ["Step 2", "Acme Rockets"],
  ["Café Wi-Fi", "Umbrella Bakery"],
].map(([name, organization_name]) => ({ id: name, name, organization_name }) as DocumentSummary);

const search = (query: string) => searchDocuments(documents, query).map((document) => document.name);

test("shows everything, sorted, before you type", () => {
  assert.deepEqual(search("  "), ["Café Wi-Fi", "Office VPN", "Step 2", "Step 10", "VPN setup"]);
});

test("puts names that start with your search first", () => {
  assert.deepEqual(search("vpn"), ["VPN setup", "Office VPN"]);
});

test("matches words in the name and organization in any order", () => {
  assert.deepEqual(search("acme vpn"), ["VPN setup"]);
  assert.deepEqual(search("vpn UMBRELLA"), ["Office VPN"]);
});

test("ignores accents", () => {
  assert.deepEqual(search("cafe"), ["Café Wi-Fi"]);
});

test("finds nothing when one word doesn't match", () => {
  assert.deepEqual(search("vpn zebra"), []);
});
