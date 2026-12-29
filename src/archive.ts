import * as vscode from "vscode";
import type { DocumentList } from "./documentList";
import { SCHEME, toDocumentId, toUri } from "./documentUri";
import type { LexfulApi } from "./lexfulApi";
import type { Linter } from "./linter";
import type { Session } from "./session";
import type { DocumentNode, DocumentSummary } from "./types";

/**
 * Archives documents, like the trash can in Lexful's web version, and brings them back.
 * Lexful has a separate delete call too, but doesn't say if it can be undone, so we don't use it.
 */
export class Archive {
  constructor(
    private readonly session: Session,
    private readonly list: DocumentList,
    private readonly linter: Linter,
  ) {}

  /** `node` is the document you clicked. Without one, this uses the document you're editing. */
  async archive(node?: DocumentNode): Promise<void> {
    const api = await this.getApi();
    const id = node?.document.id ?? getActiveDocumentId();
    if (!id) {
      throw new Error("Open a Lexful document first, or right-click one in the sidebar.");
    }
    if (findOpenDocuments(id).some((document) => document.isDirty)) {
      throw new Error("This document has unsaved edits. Save or undo them before you archive it.");
    }

    // Look it up again, so the question names what's really there now.
    const document = await api.getDocument(id);
    const archive = "Archive";
    const choice = await vscode.window.showWarningMessage(
      `Archive "${document.name}"?`,
      {
        modal: true,
        detail: `It will be removed from ${document.organization_name} in Lexful for everyone. You can restore it afterwards.`,
      },
      archive,
    );
    if (choice !== archive) {
      return;
    }

    await api.archiveDocument(id);
    await this.closeTabs(id);
    this.linter.forget(toUri(document));
    void this.offerUndo(document);
    await this.list.reload();
  }

  /** Shows the archived documents and restores the one you pick. */
  async restore(): Promise<void> {
    const api = await this.getApi();
    const rows = api.listArchivedDocuments().then((documents) =>
      documents.map((document) => ({
        label: document.name,
        description: document.organization_name,
        detail: `Archived ${new Date(document.deleted_at ?? "").toLocaleString()}`,
        document,
      })),
    );
    if ((await rows).length === 0) {
      void vscode.window.showInformationMessage("There are no archived documents.");
      return;
    }
    const row = await vscode.window.showQuickPick(rows, {
      placeHolder: "Which document do you want to restore?",
      matchOnDescription: true,
    });
    if (row) {
      await this.restoreDocument(row.document);
    }
  }

  private async offerUndo(document: DocumentSummary): Promise<void> {
    const undo = "Undo";
    const choice = await vscode.window.showInformationMessage(`Archived "${document.name}".`, undo);
    if (choice !== undo) {
      return;
    }
    try {
      await this.restoreDocument(document);
    } catch (error) {
      void vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
    }
  }

  private async restoreDocument(document: DocumentSummary): Promise<void> {
    const api = await this.getApi();
    await api.restoreDocument(document.id);
    void vscode.window.showInformationMessage(`Restored "${document.name}".`);
    await this.list.reload();
  }

  private async getApi(): Promise<LexfulApi> {
    const api = await this.session.getApi();
    if (!api) {
      throw new Error("Sign in to Lexful first.");
    }
    return api;
  }

  /** Closes the document's editors, and its preview if it has one. */
  private async closeTabs(id: string): Promise<void> {
    const tabs = vscode.window.tabGroups.all.flatMap((group) => group.tabs);
    const editors = tabs.filter(({ input }) => input instanceof vscode.TabInputText && isDocument(input.uri, id));
    // VS Code doesn't say which document a preview shows, so go by the title it gives them.
    const titles = new Set(editors.map(({ label }) => `Preview ${label}`));
    const previews = tabs.filter(
      ({ input, label }) =>
        input instanceof vscode.TabInputWebview && input.viewType.endsWith("markdown.preview") && titles.has(label),
    );
    await vscode.window.tabGroups.close([...editors, ...previews]);
  }
}

function getActiveDocumentId(): string | undefined {
  const uri = vscode.window.activeTextEditor?.document.uri;
  return uri?.scheme === SCHEME ? toDocumentId(uri) : undefined;
}

function findOpenDocuments(id: string): vscode.TextDocument[] {
  return vscode.workspace.textDocuments.filter(({ uri }) => isDocument(uri, id));
}

function isDocument(uri: vscode.Uri, id: string): boolean {
  return uri.scheme === SCHEME && toDocumentId(uri) === id;
}
