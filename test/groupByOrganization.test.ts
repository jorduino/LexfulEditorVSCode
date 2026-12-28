import assert from "node:assert/strict";
import { test } from "node:test";
import { groupByOrganization } from "../src/groupByOrganization";
import type { DocumentSummary } from "../src/types";

function fakeDocument(name: string, organizationId: string, organizationName: string): DocumentSummary {
  return {
    id: `id-of-${name}`,
    name,
    organization_id: organizationId,
    organization_name: organizationName,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
  };
}

/** Boils the result down to names so the tests are easy to read. */
function names(documents: DocumentSummary[]) {
  return groupByOrganization(documents).map((organization) => [
    organization.name,
    organization.documents.map((node) => node.document.name),
  ]);
}

test("groups documents and sorts both levels", () => {
  const documents = [
    fakeDocument("Step 10", "org-b", "Umbrella Bakery"),
    fakeDocument("VPN setup", "org-a", "acme Rockets"),
    fakeDocument("Step 2", "org-b", "Umbrella Bakery"),
  ];
  assert.deepEqual(names(documents), [
    ["acme Rockets", ["VPN setup"]],
    ["Umbrella Bakery", ["Step 2", "Step 10"]],
  ]);
});

test("keeps organizations apart when they share a name", () => {
  const documents = [fakeDocument("One", "org-a", "Acme"), fakeDocument("Two", "org-b", "Acme")];
  assert.equal(groupByOrganization(documents).length, 2);
});

test("handles an empty list", () => {
  assert.deepEqual(groupByOrganization([]), []);
});
