import * as vscode from "vscode";
import { CheckSummary } from "./checkSummary";
import type { DocumentList } from "./documentList";
import { toUri } from "./documentUri";
import { groupByOrganization } from "./groupByOrganization";
import type { Linter } from "./linter";
import type { Session } from "./session";
import type { OrganizationNode } from "./types";

/** `organization` is undefined when you want to check every document. */
interface Scope {
  name: string;
  organization?: OrganizationNode;
}

/** Runs markdownlint on many documents at once. It only reads them, and never saves anything. */
export class DocumentCheck {
  private running = false;

  constructor(
    private readonly session: Session,
    private readonly list: DocumentList,
    private readonly linter: Linter,
    private readonly log: vscode.LogOutputChannel,
  ) {
    session.onDidChange(() => this.clear());
  }

  clear(): void {
    this.linter.clearChecked();
    void vscode.commands.executeCommand("setContext", "lexful.hasCheckResults", false);
  }

  /** `node` is the organization you clicked. Without one, this asks what to check. */
  async run(node?: OrganizationNode): Promise<void> {
    if (this.running) {
      throw new Error("A check is already running.");
    }
    this.running = true;
    try {
      const scope = node ? { name: node.name, organization: node } : await this.askForScope();
      if (scope) {
        await this.check(scope);
      }
    } finally {
      this.running = false;
    }
  }

  private async askForScope(): Promise<Scope | undefined> {
    if (!(await this.session.getApi())) {
      throw new Error("Sign in to Lexful before checking documents.");
    }
    const documents = await this.list.get();
    const rows = [
      { label: "All organizations", description: String(documents.length), organization: undefined },
      ...groupByOrganization(documents).map((organization) => ({
        label: organization.name,
        description: String(organization.documents.length),
        organization,
      })),
    ];
    const row = await vscode.window.showQuickPick(rows, { placeHolder: "Which documents do you want to check?" });
    return row && { name: row.label, organization: row.organization };
  }

  private async check(scope: Scope): Promise<void> {
    const summary = new CheckSummary();
    const descriptions = new Map<string, string>();
    this.clear();

    const finished = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: `Checking ${scope.name}`, cancellable: true },
      (progress, cancellation) => this.checkAll(scope, summary, descriptions, progress, cancellation),
    );

    this.log.info(`Checked documents: ${summary}`);
    for (const [id, count] of summary.byRule) {
      this.log.info(`  ${id}: ${count} (${descriptions.get(id)})`);
    }
    if (summary.problems > 0) {
      await vscode.commands.executeCommand("setContext", "lexful.hasCheckResults", true);
      await vscode.commands.executeCommand("workbench.actions.view.problems");
    }
    void this.showSummary(finished ? String(summary) : `Stopped early. ${summary}`, summary.byRule.length > 3);
  }

  /** Returns false if you cancelled. */
  private async checkAll(
    scope: Scope,
    summary: CheckSummary,
    descriptions: Map<string, string>,
    progress: vscode.Progress<{ message?: string; increment?: number }>,
    cancellation: vscode.CancellationToken,
  ): Promise<boolean> {
    const api = await this.session.getApi();
    if (!api) {
      throw new Error("Sign in to Lexful before checking documents.");
    }

    progress.report({ message: "downloading…" });
    for await (const { documents, total } of api.readDocuments(scope.organization?.id)) {
      for (const document of documents) {
        if (cancellation.isCancellationRequested) {
          return false;
        }
        const problems = await this.linter.check(toUri(document), document.content);
        summary.add(problems.map(ruleId));
        for (const problem of problems) {
          // Leave off the details in brackets, which are about one document.
          descriptions.set(ruleId(problem), problem.message.replace(/ \[.*$/s, ""));
        }
        progress.report({ message: `${summary.documents} of ${total}`, increment: 100 / total });
        // Linting keeps the extension busy, so let it handle other things (like Cancel) in between.
        await new Promise((resolve) => setImmediate(resolve));
      }
      if (cancellation.isCancellationRequested) {
        return false;
      }
    }
    return true;
  }

  private async showSummary(message: string, hasMore: boolean): Promise<void> {
    const showAll = "Show All Rules";
    const choice = await vscode.window.showInformationMessage(message, ...(hasMore ? [showAll] : []));
    if (choice === showAll) {
      this.log.show();
    }
  }
}

function ruleId({ code }: vscode.Diagnostic): string {
  return String(typeof code === "object" ? code.value : code);
}
