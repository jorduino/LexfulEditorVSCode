import type MarkdownIt from "markdown-it";
import * as vscode from "vscode";
import { Archive } from "./archive";
import { DocumentCheck } from "./documentCheck";
import { DocumentList } from "./documentList";
import { DocumentTree } from "./documentTree";
import { toUri } from "./documentUri";
import { LexfulFileSystem } from "./lexfulFileSystem";
import { LexfulLinks } from "./lexfulLinks";
import { Linter } from "./linter";
import { MarkdownFixes, fixActiveDocument } from "./markdownFixes";
import { PreviewImages } from "./previewImages";
import { pickDocument } from "./searchBox";
import { Session } from "./session";
import type { DocumentNode, OrganizationNode } from "./types";
import { Updater } from "./updater";

/** What VS Code's Markdown preview looks for, because of "markdown.markdownItPlugins" in package.json. */
interface MarkdownPreviewAddOn {
  extendMarkdownIt(markdown: MarkdownIt): MarkdownIt;
}

/** VS Code calls this once, the first time the extension is needed. It connects all the pieces. */
export async function activate(context: vscode.ExtensionContext): Promise<MarkdownPreviewAddOn> {
  // Shows up in the Output panel as "Lexful".
  const log = vscode.window.createOutputChannel("Lexful", { log: true });
  const session = new Session(context.secrets, log);
  const list = new DocumentList(session);
  const tree = new DocumentTree(list);
  const linter = new Linter();
  const check = new DocumentCheck(session, list, linter, log);
  const images = new PreviewImages(session);
  const links = new LexfulLinks(context.extension.id, session, list, openDocument);
  const archive = new Archive(session, list, linter);
  const updater = new Updater(context, log);

  // Anything pushed onto subscriptions is cleaned up when the extension stops.
  context.subscriptions.push(
    log,
    new LexfulFileSystem(session).register(),
    images.register(),
    links.register(),
    updater.register(),
    linter.register(),
    new MarkdownFixes().register(),
    vscode.window.createTreeView("lexful.documents", { treeDataProvider: tree, showCollapseAll: true }),
    command("lexful.signIn", () => session.signIn()),
    command("lexful.signOut", () => session.signOut()),
    command("lexful.refresh", () =>
      // Shows a progress bar at the top of the sidebar.
      vscode.window.withProgress({ location: { viewId: "lexful.documents" } }, () => list.reload()),
    ),
    command("lexful.searchDocuments", async () => {
      if (!(await session.getApi())) {
        throw new Error("Sign in to Lexful before searching.");
      }
      const document = await pickDocument(list);
      if (document) {
        await openDocument(toUri(document));
      }
    }),
    command("lexful.checkDocuments", (node?: OrganizationNode) => check.run(node)),
    command("lexful.clearCheckResults", () => check.clear()),
    command("lexful.fixDocument", fixActiveDocument),
    command("lexful.archiveDocument", (node?: DocumentNode) => archive.archive(node)),
    command("lexful.restoreDocument", () => archive.restore()),
    command("lexful.checkForUpdates", () => updater.checkNow()),
    command("lexful.openDocument", openDocument),
    command("lexful.openInBrowser", openInBrowser),
    session.onDidChange(() => updateSignedIn(session)),
  );

  await updateSignedIn(session);
  return { extendMarkdownIt: (markdown) => links.extendMarkdownIt(images.extendMarkdownIt(markdown)) };
}

/** Registers a command that shows its errors to the user. */
function command<Args extends unknown[]>(id: string, run: (...args: Args) => unknown): vscode.Disposable {
  return vscode.commands.registerCommand(id, async (...args: Args) => {
    try {
      await run(...args);
    } catch (error) {
      void vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
    }
  });
}

/** package.json uses `lexful.signedIn` to decide which buttons to show. */
async function updateSignedIn(session: Session): Promise<void> {
  const signedIn = (await session.getApi()) !== undefined;
  await vscode.commands.executeCommand("setContext", "lexful.signedIn", signedIn);
}

async function openDocument(uri: vscode.Uri): Promise<void> {
  await vscode.window.showTextDocument(uri, { viewColumn: vscode.ViewColumn.One });
  if (vscode.workspace.getConfiguration("lexful").get<boolean>("openPreviewToSide")) {
    await vscode.commands.executeCommand("markdown.showPreviewToSide", uri);
  }
}

async function openInBrowser(node: DocumentNode): Promise<void> {
  const url = node.document.metadata?.app_url;
  if (!url) {
    throw new Error("Lexful didn't give a web address for this document.");
  }
  await vscode.env.openExternal(vscode.Uri.parse(url));
}
