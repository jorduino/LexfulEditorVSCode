import * as vscode from "vscode";
import type { DocumentList } from "./documentList";
import { searchDocuments } from "./searchDocuments";
import type { DocumentSummary } from "./types";

interface Row extends vscode.QuickPickItem {
  document?: DocumentSummary;
}

/** Shows the search box. Returns the document you picked, or undefined if you closed it. */
export async function pickDocument(list: DocumentList): Promise<DocumentSummary | undefined> {
  const box = vscode.window.createQuickPick<Row>();
  box.placeholder = "Search Lexful documents by name or organization";
  box.busy = true;

  const showResults = () => {
    if (!list.current) {
      return;
    }
    const selected = box.activeItems[0]?.document?.id;
    box.items = toRows(searchDocuments(list.current, box.value));
    // If the list was refreshed while you were choosing, stay on the same document.
    const again = box.items.filter((row) => row.document && row.document.id === selected);
    if (again.length > 0) {
      box.activeItems = again;
    }
  };

  const listeners = [
    list.onDidChange(showResults),
    box.onDidChangeValue(() => {
      box.activeItems = []; // Typing something new goes back to the best match.
      showResults();
    }),
  ];
  const picked = new Promise<DocumentSummary | undefined>((resolve) => {
    listeners.push(
      box.onDidAccept(() => {
        const document = box.activeItems[0]?.document;
        if (document) {
          resolve(document);
        }
      }),
      box.onDidHide(() => resolve(undefined)),
    );
  });

  // Show what we already have straight away, then check Lexful for anything newer.
  showResults();
  box.show();
  void list.reload().then(
    () => {
      box.busy = false;
      showResults();
    },
    (error: unknown) => {
      box.busy = false;
      if (!list.current) {
        box.hide();
      }
      void vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
    },
  );

  try {
    return await picked;
  } finally {
    listeners.forEach((listener) => listener.dispose());
    box.dispose();
  }
}

function toRows(documents: DocumentSummary[]): Row[] {
  return documents.length > 0
    ? documents.map((document) => ({
        label: document.name,
        description: document.organization_name,
        iconPath: new vscode.ThemeIcon("markdown"),
        alwaysShow: true, // We've already filtered these, so VS Code shouldn't do it again.
        document,
      }))
    : [{ label: "No matching documents", alwaysShow: true }];
}
