import type { DocumentSummary, OrganizationNode } from "./types";

/**
 * Turns Lexful's flat list of documents into organizations that each hold
 * their own documents, with both levels sorted by name.
 */
export function groupByOrganization(documents: DocumentSummary[]): OrganizationNode[] {
  // Keyed by id, because two organizations could share a name.
  const organizations = new Map<string, OrganizationNode>();

  for (const document of documents) {
    let organization = organizations.get(document.organization_id);
    if (!organization) {
      organization = {
        kind: "organization",
        id: document.organization_id,
        name: document.organization_name,
        documents: [],
      };
      organizations.set(document.organization_id, organization);
    }
    organization.documents.push({ kind: "document", document });
  }

  const sorted = [...organizations.values()].sort((a, b) => compareNames(a.name, b.name));
  for (const organization of sorted) {
    organization.documents.sort((a, b) => compareNames(a.document.name, b.document.name));
  }
  return sorted;
}

/** Ignores case, and puts "Step 2" before "Step 10". */
function compareNames(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
}
