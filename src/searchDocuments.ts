import type { DocumentSummary } from "./types";

/**
 * Finds documents where every word you typed appears in the name or the organization,
 * in any order. So "acme vpn" finds "VPN setup" in Acme Rockets.
 */
export function searchDocuments(documents: DocumentSummary[], query: string): DocumentSummary[] {
  const words = simplify(query).split(/\s+/).filter(Boolean);

  return documents
    .map((document) => ({ document, score: score(document, words) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score || compare(a.document, b.document))
    .map(({ document }) => document);
}

/** 0 means no match. Words found in the document's name count for more. */
function score(document: DocumentSummary, words: string[]): number {
  const name = simplify(document.name);
  const organization = simplify(document.organization_name);

  let total = 1;
  for (const word of words) {
    if (name.startsWith(word)) {
      total += 3;
    } else if (name.includes(word)) {
      total += 2;
    } else if (organization.includes(word)) {
      total += 1;
    } else {
      return 0;
    }
  }
  return total;
}

/** Ignores case and accents, so "cafe" finds "Café". */
function simplify(text: string): string {
  return text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
}

function compare(a: DocumentSummary, b: DocumentSummary): number {
  const options = { numeric: true, sensitivity: "base" } as const;
  return (
    a.name.localeCompare(b.name, undefined, options) ||
    a.organization_name.localeCompare(b.organization_name, undefined, options)
  );
}
