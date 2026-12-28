import type { LintError } from "markdownlint";
import * as vscode from "vscode";
import { SCHEME } from "./documentUri";
import { changedLines, findErrors, fixAll, fixOne, isFixable } from "./fixMarkdown";
import { RULES } from "./linter";

const FIX_ALL = vscode.CodeActionKind.SourceFixAll.append("lexful");

/** Offers fixes on the light bulb (Cmd+.) and in the Problems panel. They change the editor, not Lexful. */
export class MarkdownFixes implements vscode.CodeActionProvider {
  register(): vscode.Disposable {
    return vscode.languages.registerCodeActionsProvider({ scheme: SCHEME, language: "markdown" }, this, {
      providedCodeActionKinds: [vscode.CodeActionKind.QuickFix, FIX_ALL],
    });
  }

  provideCodeActions(
    document: vscode.TextDocument,
    range: vscode.Range,
    { only }: vscode.CodeActionContext,
  ): vscode.CodeAction[] {
    const text = document.getText();
    const fixable = findErrors(text, RULES).filter(isFixable);
    if (fixable.length === 0) {
      return [];
    }

    const everything = "Fix all supported Markdown problems";
    if (only?.intersects(vscode.CodeActionKind.Source)) {
      return [createAction(document, everything, fixAll(text, RULES), FIX_ALL)];
    }

    const here = fixable.filter(({ lineNumber }) => lineNumber - 1 >= range.start.line && lineNumber - 1 <= range.end.line);
    if (here.length === 0) {
      return [];
    }
    const rules = new Map(here.map((error) => [ruleId(error), error]));
    return [
      ...here.map((error) =>
        createAction(document, `Fix ${ruleId(error)}: ${error.ruleDescription}`, fixOne(text, error)),
      ),
      ...[...rules.keys()].map((id) =>
        createAction(document, `Fix every ${id} problem in this document`, fixAll(text, RULES, id)),
      ),
      createAction(document, everything, fixAll(text, RULES)),
    ];
  }
}

/** Fixes what it can in the document you're looking at, and says what's left. */
export async function fixActiveDocument(): Promise<void> {
  const document = vscode.window.activeTextEditor?.document;
  if (document?.uri.scheme !== SCHEME) {
    throw new Error("Open a Lexful document first, and click in its text.");
  }

  const text = document.getText();
  const fixed = fixAll(text, RULES);
  const before = findErrors(text, RULES).length;
  const left = findErrors(fixed, RULES).length;
  if (fixed !== text && !(await vscode.workspace.applyEdit(createEdit(document, fixed)))) {
    throw new Error("VS Code couldn't apply the fixes. Try again.");
  }

  if (before === 0) {
    void vscode.window.showInformationMessage("No Markdown problems found.");
  } else if (fixed === text) {
    void vscode.window.showInformationMessage("None of these problems can be fixed automatically.");
  } else {
    const rest = left > 0 ? ` ${left} left to fix by hand.` : "";
    void vscode.window.showInformationMessage(`Fixed what could be fixed automatically.${rest} Save to update Lexful.`);
  }
}

function createAction(
  document: vscode.TextDocument,
  title: string,
  fixed: string,
  kind = vscode.CodeActionKind.QuickFix,
): vscode.CodeAction {
  const action = new vscode.CodeAction(title, kind);
  action.edit = createEdit(document, fixed);
  return action;
}

function createEdit(document: vscode.TextDocument, fixed: string): vscode.WorkspaceEdit {
  const newline = document.eol === vscode.EndOfLine.CRLF ? "\r\n" : "\n";
  const split = (text: string) => text.split(/\r\n|\r|\n/);
  const { start, end, lines } = changedLines(split(document.getText()), split(fixed));

  const edit = new vscode.WorkspaceEdit();
  if (end < document.lineCount) {
    const text = lines.map((line) => line + newline).join("");
    edit.replace(document.uri, new vscode.Range(start, 0, end, 0), text);
  } else {
    // The change reaches the end of the document, where the last line has no newline after it.
    const from = start > 0 ? document.lineAt(start - 1).range.end : new vscode.Position(0, 0);
    const text = (start > 0 && lines.length > 0 ? newline : "") + lines.join(newline);
    edit.replace(document.uri, new vscode.Range(from, document.lineAt(document.lineCount - 1).range.end), text);
  }
  return edit;
}

function ruleId(error: LintError): string {
  return error.ruleNames[0] ?? "markdownlint";
}
