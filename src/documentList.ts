import * as vscode from "vscode";
import type { Session } from "./session";
import type { DocumentSummary } from "./types";

/** The list of documents, shared by the sidebar and the search so it's only downloaded once. */
export class DocumentList {
  private documents: DocumentSummary[] | undefined;
  private loading: Promise<DocumentSummary[]> | undefined;
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;

  constructor(private readonly session: Session) {
    session.onDidChange(() => {
      this.documents = undefined;
      this.loading = undefined;
      this.changed.fire();
    });
  }

  /** What was downloaded last, if anything. */
  get current(): DocumentSummary[] | undefined {
    return this.documents;
  }

  async get(): Promise<DocumentSummary[]> {
    return this.documents ?? this.reload();
  }

  /** Downloads the list again. Calling this twice at once only downloads it once. */
  reload(): Promise<DocumentSummary[]> {
    if (!this.loading) {
      const loading = this.download().finally(() => {
        if (this.loading === loading) {
          this.loading = undefined;
        }
      });
      this.loading = loading;
    }
    return this.loading;
  }

  private async download(): Promise<DocumentSummary[]> {
    const api = await this.session.getApi();
    const documents = api ? await api.listDocuments() : [];

    // Drop the result if you signed out, or in as someone else, in the meantime.
    if (api !== (await this.session.getApi())) {
      return this.get();
    }
    const isNew = JSON.stringify(documents) !== JSON.stringify(this.documents);
    this.documents = documents;
    if (isNew) {
      this.changed.fire();
    }
    return documents;
  }
}
