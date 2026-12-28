import * as vscode from "vscode";
import { toDocumentId } from "./documentUri";
import { LexfulApiError } from "./lexfulApi";
import type { Session } from "./session";
import type { LexfulDocument } from "./types";

/**
 * Lets VS Code treat Lexful documents as files.
 * Saving isn't built yet, so everything that would change a document is refused.
 */
export class LexfulFileSystem implements vscode.FileSystemProvider {
  private readonly changed = new vscode.EventEmitter<vscode.FileChangeEvent[]>();
  readonly onDidChangeFile = this.changed.event;

  constructor(private readonly session: Session) {}

  /** VS Code asks for this before it opens a file. */
  async stat(uri: vscode.Uri): Promise<vscode.FileStat> {
    if (!toDocumentId(uri)) {
      throw vscode.FileSystemError.FileNotFound(uri);
    }
    const document = await this.fetchDocument(uri);
    return {
      type: vscode.FileType.File,
      ctime: Date.parse(document.created_at),
      mtime: Date.parse(document.updated_at),
      size: Buffer.byteLength(document.content, "utf8"),
      permissions: vscode.FilePermission.Readonly,
    };
  }

  /** Returns the text exactly as Lexful stores it, with no tidying up. */
  async readFile(uri: vscode.Uri): Promise<Uint8Array> {
    const document = await this.fetchDocument(uri);
    return Buffer.from(document.content, "utf8");
  }

  writeFile(uri: vscode.Uri): never {
    throw vscode.FileSystemError.NoPermissions(uri);
  }

  delete(uri: vscode.Uri): never {
    throw vscode.FileSystemError.NoPermissions(uri);
  }

  rename(uri: vscode.Uri): never {
    throw vscode.FileSystemError.NoPermissions(uri);
  }

  createDirectory(uri: vscode.Uri): never {
    throw vscode.FileSystemError.NoPermissions(uri);
  }

  readDirectory(): [string, vscode.FileType][] {
    return []; // The sidebar lists documents, so there are no folders to browse.
  }

  watch(): vscode.Disposable {
    return new vscode.Disposable(() => {}); // Lexful has no way to tell us about changes.
  }

  private async fetchDocument(uri: vscode.Uri): Promise<LexfulDocument> {
    const id = toDocumentId(uri);
    if (!id) {
      throw vscode.FileSystemError.FileNotFound(uri);
    }
    const api = await this.session.getApi();
    if (!api) {
      throw vscode.FileSystemError.Unavailable("Sign in to Lexful to open this document.");
    }
    try {
      const document = await api.getDocument(id);
      // A document that was never written in might not have any content at all.
      return { ...document, content: document.content ?? "" };
    } catch (error) {
      if (error instanceof LexfulApiError && error.status === 404) {
        throw vscode.FileSystemError.FileNotFound(uri);
      }
      throw vscode.FileSystemError.Unavailable(error instanceof Error ? error.message : String(error));
    }
  }
}
