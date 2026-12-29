import * as vscode from "vscode";
import { SCHEME, toDocumentId } from "./documentUri";
import { LexfulApiError, type LexfulApi } from "./lexfulApi";
import { checkSave, sameText, size } from "./saveCheck";
import type { Session } from "./session";
import type { LexfulDocument } from "./types";

/** Shows what's in Lexful right now, for comparing against your own edits. */
const CURRENT_SCHEME = "lexful-current";

/** Lets VS Code open and save Lexful documents as if they were files. */
export class LexfulFileSystem implements vscode.FileSystemProvider {
  private readonly changed = new vscode.EventEmitter<vscode.FileChangeEvent[]>();
  readonly onDidChangeFile = this.changed.event;

  // These are all keyed by the document's address.
  /** The text Lexful had when each open document was last in sync with it. */
  private readonly opened = new Map<string, string>();
  /** The text VS Code last loaded into an editor. */
  private readonly loaded = new Map<string, string>();
  /** The text Lexful had when VS Code last checked. */
  private readonly seenByVSCode = new Map<string, string>();
  /** Why VS Code is saving: because you asked, or because of auto-save. */
  private readonly saveReasons = new Map<string, vscode.TextDocumentSaveReason>();

  constructor(private readonly session: Session) {}

  register(): vscode.Disposable {
    const rememberIfSynced = (document: vscode.TextDocument, textChanged = false) => {
      if (document.uri.scheme !== SCHEME || document.isDirty) {
        return;
      }
      // VS Code reports your first keystroke before it marks the document as having unsaved
      // edits. So when the text changes, only trust it if it's what was just loaded.
      const key = document.uri.toString();
      if (!textChanged || sameText(document.getText(), this.loaded.get(key))) {
        this.opened.set(key, document.getText());
      }
    };
    vscode.workspace.textDocuments.forEach((document) => rememberIfSynced(document));

    return vscode.Disposable.from(
      vscode.workspace.registerFileSystemProvider(SCHEME, this, { isCaseSensitive: true }),
      vscode.workspace.registerTextDocumentContentProvider(CURRENT_SCHEME, {
        provideTextDocumentContent: async (uri) => (await this.fetchDocument(uri)).content,
      }),
      vscode.workspace.onDidOpenTextDocument((document) => rememberIfSynced(document)),
      vscode.workspace.onDidChangeTextDocument(({ document, contentChanges }) =>
        rememberIfSynced(document, contentChanges.length > 0),
      ),
      vscode.workspace.onWillSaveTextDocument(({ document, reason }) => {
        if (document.uri.scheme === SCHEME) {
          this.saveReasons.set(document.uri.toString(), reason);
        }
      }),
      vscode.workspace.onDidCloseTextDocument(({ uri }) => {
        this.opened.delete(uri.toString());
        this.loaded.delete(uri.toString());
        this.seenByVSCode.delete(uri.toString());
        this.saveReasons.delete(uri.toString());
      }),
    );
  }

  /** VS Code asks for this before it opens a file, and again before and after it saves one. */
  async stat(uri: vscode.Uri): Promise<vscode.FileStat> {
    const document = await this.fetchDocument(uri);
    this.seenByVSCode.set(uri.toString(), document.content);
    return {
      type: vscode.FileType.File,
      ctime: Date.parse(document.created_at),
      mtime: Date.parse(document.updated_at),
      size: size(document.content),
    };
  }

  /** Returns the text exactly as Lexful stores it, with no tidying up. */
  async readFile(uri: vscode.Uri): Promise<Uint8Array> {
    const document = await this.fetchDocument(uri);
    this.loaded.set(uri.toString(), document.content);
    return Buffer.from(document.content, "utf8");
  }

  /**
   * Saves straight to Lexful, and only stops to ask when something looks wrong.
   * Throwing an error here keeps your edits in the editor as unsaved changes.
   */
  async writeFile(uri: vscode.Uri, bytes: Uint8Array): Promise<void> {
    const key = uri.toString();
    const reason = this.saveReasons.get(key);
    this.saveReasons.delete(key);
    if (reason !== undefined && reason !== vscode.TextDocumentSaveReason.Manual) {
      throw notSaved("Auto-save is ignored for Lexful documents, so unfinished edits don't go live. Save it yourself when you're ready.");
    }

    const next = decode(bytes);
    const current = await this.fetchDocument(uri);
    if (current.deleted_at) {
      throw notSaved("This document was archived in Lexful. Restore it first, then save again.");
    }
    const decision = checkSave({
      next,
      current: current.content,
      opened: this.opened.get(key),
      seenByVSCode: this.seenByVSCode.get(key),
    });

    if (decision === "confirm-overwrite") {
      await this.confirmOverwrite(uri, current.name, this.opened.has(key));
    }
    if (decision === "confirm-empty" || (decision === "confirm-overwrite" && next.trim() === "")) {
      await confirmEmpty(current.name);
    }
    if (decision !== "already-saved") {
      await this.callApi(uri, (api, id) => api.updateContent(id, next));
    }
    this.opened.set(key, next);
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

  private async confirmOverwrite(uri: vscode.Uri, name: string, sureItChanged: boolean): Promise<void> {
    const compare = "Compare";
    const overwrite = "Overwrite";
    const choice = await vscode.window.showWarningMessage(
      sureItChanged
        ? `"${name}" changed in Lexful after you opened it.`
        : `"${name}" may have changed in Lexful since you started editing it.`,
      { modal: true, detail: "Saving now would replace what's in Lexful with your version." },
      compare,
      overwrite,
    );
    if (choice === overwrite) {
      return;
    }
    if (choice === compare) {
      // The unique query stops VS Code from showing an old copy.
      const current = uri.with({ scheme: CURRENT_SCHEME, query: String(Date.now()) });
      void vscode.commands.executeCommand("vscode.diff", current, uri, `${name}: Lexful ↔ Your Version`);
      throw notSaved("Bring over anything you want to keep, then save again and choose Overwrite.");
    }
    throw notSaved("The save was cancelled. Your edits are still in the editor.");
  }

  private async fetchDocument(uri: vscode.Uri): Promise<LexfulDocument> {
    const document = await this.callApi(uri, (api, id) => api.getDocument(id));
    // A document that was never written in might not have any content at all.
    return { ...document, content: document.content ?? "" };
  }

  /** Runs an API call and turns its failures into errors VS Code understands. */
  private async callApi<T>(uri: vscode.Uri, run: (api: LexfulApi, id: string) => Promise<T>): Promise<T> {
    const id = toDocumentId(uri);
    if (!id) {
      throw vscode.FileSystemError.FileNotFound(uri);
    }
    const api = await this.session.getApi();
    if (!api) {
      throw vscode.FileSystemError.Unavailable("Sign in to Lexful first.");
    }
    try {
      return await run(api, id);
    } catch (error) {
      if (error instanceof LexfulApiError && error.status === 404) {
        throw vscode.FileSystemError.FileNotFound(uri);
      }
      throw vscode.FileSystemError.Unavailable(error instanceof Error ? error.message : String(error));
    }
  }
}

async function confirmEmpty(name: string): Promise<void> {
  const saveEmpty = "Save Empty Document";
  const choice = await vscode.window.showWarningMessage(
    `Remove everything from "${name}"?`,
    { modal: true, detail: "The document in Lexful will be left with no content." },
    saveEmpty,
  );
  if (choice !== saveEmpty) {
    throw notSaved("The save was cancelled, so the document in Lexful still has its content.");
  }
}

function notSaved(message: string): vscode.FileSystemError {
  return vscode.FileSystemError.Unavailable(message);
}

/** Lexful stores UTF-8. Refuse anything else instead of saving garbled text. */
function decode(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw notSaved("This document isn't using UTF-8. Change its encoding in the status bar, then save again.");
  }
}
