import * as vscode from "vscode";
import type { DocumentSummary } from "./types";

export const SCHEME = "lexful";

/**
 * Every document gets an address like lexful://<document id>/<organization>/<name>.md
 * The id finds the document. The rest is what VS Code shows above the editor.
 */
export function toUri(document: DocumentSummary): vscode.Uri {
  const folder = toPathPart(document.organization_name, "Unknown Organization");
  const fileName = toPathPart(document.name, "Untitled");
  return vscode.Uri.from({ scheme: SCHEME, authority: document.id, path: `/${folder}/${fileName}.md` });
}

/** The document id, or undefined if the address isn't a document. */
export function toDocumentId(uri: vscode.Uri): string | undefined {
  const [, folder, fileName, ...rest] = uri.path.split("/");
  return folder && fileName?.endsWith(".md") && rest.length === 0 ? uri.authority || undefined : undefined;
}

/** A slash in a name would look like another folder. */
function toPathPart(name: string, fallback: string): string {
  return name.replace(/[\\/]/g, "-") || fallback;
}
