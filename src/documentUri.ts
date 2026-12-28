import * as vscode from "vscode";
import type { DocumentSummary } from "./types";

export const SCHEME = "lexful";

/**
 * Every document gets an address like lexful:/<document id>/<name>.md
 * The id finds the document. The name is only there so the tab looks right.
 */
export function toUri(document: DocumentSummary): vscode.Uri {
  const fileName = document.name.replace(/[\\/]/g, "-") || "Untitled";
  return vscode.Uri.from({ scheme: SCHEME, path: `/${document.id}/${fileName}.md` });
}

/** The document id, or undefined if the address isn't a document. */
export function toDocumentId(uri: vscode.Uri): string | undefined {
  const [, id, fileName, ...rest] = uri.path.split("/");
  return id && fileName?.endsWith(".md") && rest.length === 0 ? id : undefined;
}
