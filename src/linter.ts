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
};

const TYPING_DELAY_MS = 300;

/** Underlines Markdown problems in Lexful documents and lists them in the Problems panel. */
export function registerLinter(context: vscode.ExtensionContext): void {
  const diagnostics = vscode.languages.createDiagnosticCollection("lexful-markdownlint");
  const timers = new Map<string, NodeJS.Timeout>();

  const schedule = (document: vscode.TextDocument, delay: number) => {
    if (document.uri.scheme !== SCHEME || document.languageId !== "markdown") {
      return;
    }
    const key = document.uri.toString();
    clearTimeout(timers.get(key));
    timers.set(key, setTimeout(() => void run(document), delay));
  };

  const run = async (document: vscode.TextDocument) => {
    const version = document.version;
    const problems = await findProblems(document);
    if (!document.isClosed && document.version === version) {
      diagnostics.set(document.uri, problems);
    }
  };

  context.subscriptions.push(
    diagnostics,
    vscode.workspace.onDidOpenTextDocument((document) => schedule(document, 0)),
    vscode.workspace.onDidChangeTextDocument(({ document }) => schedule(document, TYPING_DELAY_MS)),
    vscode.workspace.onDidCloseTextDocument(({ uri }) => {
      clearTimeout(timers.get(uri.toString()));
      timers.delete(uri.toString());
      diagnostics.delete(uri);
    }),
  );
  vscode.workspace.textDocuments.forEach((document) => schedule(document, 0));
}

function findProblems(document: vscode.TextDocument): Promise<vscode.Diagnostic[]> {
  return new Promise((resolve) => {
    lint({ strings: { document: document.getText() }, config: RULES }, (error, results) => {
      if (error) {
        console.error("markdownlint failed", error);
      }
      resolve((results?.document ?? []).map((problem) => toDiagnostic(document, problem)));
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

function toDiagnostic(document: vscode.TextDocument, problem: Problem): vscode.Diagnostic {
  // markdownlint counts lines and columns from 1. VS Code counts from 0.
  let range = document.lineAt(problem.lineNumber - 1).range;
  const [column, length] = problem.errorRange ?? [];
  if (column !== undefined && length !== undefined) {
    const start = range.start.translate(0, column - 1);
    range = new vscode.Range(start, start.translate(0, length));
  }

  const [id = "markdownlint"] = problem.ruleNames;
  const detail = problem.errorDetail ? ` [${problem.errorDetail}]` : "";
  const diagnostic = new vscode.Diagnostic(range, problem.ruleDescription + detail, vscode.DiagnosticSeverity.Warning);
  diagnostic.source = "markdownlint";
  diagnostic.code = problem.ruleInformation
    ? { value: id, target: vscode.Uri.parse(problem.ruleInformation) }
    : id;
  return diagnostic;
}
