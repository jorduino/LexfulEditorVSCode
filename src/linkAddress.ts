/** Something in Lexful that a document links to. */
export interface LinkTarget {
  /** The kind of asset, such as "system.document". */
  type: string;
  id: string;
}

// Lexful's web editor writes links as [text](#lexful:<type>:<id>)
const LINK = /#lexful:([\w.-]+):([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})/i;

/** Reads a whole link address, or returns undefined if it isn't a Lexful link. */
export function parseLink(address: string): LinkTarget | undefined {
  const match = new RegExp(`^${LINK.source}$`, "i").exec(address);
  return match?.[1] && match[2] ? { type: match[1], id: match[2] } : undefined;
}

/** Finds every Lexful link in some text, and where each one starts and ends. */
export function findLinks(text: string): (LinkTarget & { start: number; end: number })[] {
  return [...text.matchAll(new RegExp(LINK.source, "gi"))].map((match) => ({
    type: match[1] ?? "",
    id: match[2] ?? "",
    start: match.index,
    end: match.index + match[0].length,
  }));
}
