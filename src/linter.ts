import type { Configuration } from "markdownlint";
import { lint } from "markdownlint/async";
import * as vscode from "vscode";
import { SCHEME } from "./documentUri";

// The markdownlint extension ignores documents that aren't ordinary files,
// so we run the same rules ourselves. Add or remove rules here.
const RULES: Configuration = {
  default: true,
  MD012: false, // Extra blank lines are real spacing in Lexful's web editor.
  MD013: false, // Line length. The markdownlint extension turns this off too.
  MD047: false, // Lexful's web editor removes the newline at the end of the file.
  MD051: { ignored_pattern: "lexful:" }, // Lexful's own links look like broken links to a heading.
};

const TYPING_DELAY_MS = 300;

/** Underlines Markdown problems in Lexful documents and lists them in the Problems panel. */
export class Linter {
  private readonly diagnostics = vscode.languages.createDiagnosticCollection("lexful-markdownlint");
  private readonly timers = new Map<string, NodeJS.Timeout>();
  /** What the last check of many documents found, so closing a document doesn't lose it. */
  private readonly checked = new Map<string, vscode.Diagnostic[]>();

  register(): vscode.Disposable {
    vscode.workspace.textDocuments.forEach((document) => this.schedule(document, 0));
    return vscode.Disposable.from(
      this.diagnostics,
      vscode.workspace.onDidOpenTextDocument((document) => this.schedule(document, 0)),
      vscode.workspace.onDidChangeTextDocument(({ document }) => this.schedule(document, TYPING_DELAY_MS)),
      vscode.workspace.onDidSaveTextDocument((document) => this.schedule(document, 0)),
      vscode.workspace.onDidCloseTextDocument(({ uri }) => {
        clearTimeout(this.timers.get(uri.toString()));
        this.timers.delete(uri.toString());
        this.diagnostics.set(uri, this.checked.get(uri.toString()));
      }),
    );
  }

  /** Checks a document that doesn't have to be open, and returns the problems it found. */
  async check(uri: vscode.Uri, text: string): Promise<vscode.Diagnostic[]> {
    const problems = await findProblems(text);
    this.checked.set(uri.toString(), problems);
    // An open document already shows its own problems, which include your unsaved edits.
    if (!findOpenDocument(uri)) {
      this.diagnostics.set(uri, problems);
    }
    return problems;
  }

  /** Drops a document's problems, for when it's been archived. */
  forget(uri: vscode.Uri): void {
    this.checked.delete(uri.toString());
    this.diagnostics.delete(uri);
  }

  /** Forgets the last check. Open documents keep showing their own problems. */
  clearChecked(): void {
    this.checked.clear();
    this.diagnostics.clear();
    vscode.workspace.textDocuments.forEach((document) => this.schedule(document, 0));
  }

  private schedule(document: vscode.TextDocument, delay: number): void {
    if (document.uri.scheme !== SCHEME || document.languageId !== "markdown") {
      return;
    }
    const key = document.uri.toString();
    clearTimeout(this.timers.get(key));
    this.timers.set(key, setTimeout(() => void this.run(document), delay));
  }

  private async run(document: vscode.TextDocument): Promise<void> {
    const version = document.version;
    const problems = await findProblems(document.getText());
    if (document.isClosed || document.version !== version) {
      return;
    }
    this.diagnostics.set(document.uri, problems);
    const key = document.uri.toString();
    if (this.checked.has(key) && !document.isDirty) {
      this.checked.set(key, problems);
    }
  }
}

function findOpenDocument(uri: vscode.Uri): vscode.TextDocument | undefined {
  return vscode.workspace.textDocuments.find((document) => document.uri.toString() === uri.toString());
}

function findProblems(text: string): Promise<vscode.Diagnostic[]> {
  const lines = text.split(/\r\n|\r|\n/);
  return new Promise((resolve, reject) => {
    lint({ strings: { document: text }, config: RULES }, (error, results) => {
      if (error) {
        reject(error);
      } else {
        resolve((results?.document ?? []).map((problem) => toDiagnostic(lines, problem)));
      }
    });
  });
}

type Problem = {
  lineNumber: number;
  ruleNames: string[];
  ruleDescription: string;
  ruleInformation: string | null;
  errorDetail: string | null;
  errorRange: number[] | null;
};

function toDiagnostic(lines: string[], problem: Problem): vscode.Diagnostic {
  // markdownlint counts lines and columns from 1. VS Code counts from 0.
  const line = problem.lineNumber - 1;
  let range = new vscode.Range(line, 0, line, lines[line]?.length ?? 0);
  const [column, length] = problem.errorRange ?? [];
  if (column !== undefined && length !== undefined) {
    range = new vscode.Range(line, column - 1, line, column - 1 + length);
  }

  const [id = "markdownlint"] = problem.ruleNames;
  const detail = problem.errorDetail ? ` [${problem.errorDetail}]` : "";
  const diagnostic = new vscode.Diagnostic(range, problem.ruleDescription + detail, vscode.DiagnosticSeverity.Warning);
  // Not "markdownlint": that extension would think these are its own, and offer fixes that don't work here.
  diagnostic.source = "Lexful";
  diagnostic.code = problem.ruleInformation
    ? { value: id, target: vscode.Uri.parse(problem.ruleInformation) }
    : id;
  return diagnostic;
}

export { RULES };
