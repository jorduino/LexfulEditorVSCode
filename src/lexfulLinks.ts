import type MarkdownIt from "markdown-it";
import * as vscode from "vscode";
import type { DocumentList } from "./documentList";
import { SCHEME, toUri } from "./documentUri";
import { findLinks, parseLink, type LinkTarget } from "./linkAddress";
import type { Session } from "./session";

/** Makes Lexful's links between documents work in the editor (Cmd+click) and in the preview. */
export class LexfulLinks implements vscode.DocumentLinkProvider, vscode.UriHandler {
  constructor(
    private readonly extensionId: string,
    private readonly session: Session,
    private readonly list: DocumentList,
    private readonly openDocument: (uri: vscode.Uri) => Promise<void>,
  ) {}

  register(): vscode.Disposable {
    return vscode.Disposable.from(
      vscode.languages.registerDocumentLinkProvider({ scheme: SCHEME, language: "markdown" }, this),
      vscode.window.registerUriHandler(this),
    );
  }

  /** Finds the links in the editor. */
  provideDocumentLinks(document: vscode.TextDocument): vscode.DocumentLink[] {
    return findLinks(document.getText()).map(({ type, id, start, end }) => {
      const range = new vscode.Range(document.positionAt(start), document.positionAt(end));
      const link = new vscode.DocumentLink(range, this.toAddress({ type, id }));
      link.tooltip = type === "system.document" ? "Open this document" : "Open in Lexful";
      return link;
    });
  }

  /**
   * The preview treats every link starting with # as a heading on the same page. So while
   * it's drawing, swap Lexful's links for ones that VS Code sends back to this extension.
   */
  extendMarkdownIt(markdown: MarkdownIt): MarkdownIt {
    const drawLink = markdown.renderer.rules.link_open;

    markdown.renderer.rules.link_open = (tokens, index, options, env, self) => {
      const draw = () =>
        drawLink ? drawLink(tokens, index, options, env, self) : self.renderToken(tokens, index, options);

      const token = tokens[index];
      const address = token?.attrGet("href");
      const target = address ? parseLink(address) : undefined;
      const documentUri = env?.currentDocument as vscode.Uri | undefined;
      if (!token || !address || !target || documentUri?.scheme !== SCHEME) {
        return draw();
      }

      // VS Code reuses tokens between refreshes, so put the original address back afterwards.
      const newAddress = this.toAddress(target).toString();
      const originalData = token.attrGet("data-href");
      token.attrSet("href", newAddress);
      token.attrSet("data-href", newAddress);
      try {
        return draw();
      } finally {
        token.attrSet("href", address);
        token.attrSet("data-href", originalData ?? address);
      }
    };
    return markdown;
  }

  /**
   * VS Code calls this when one of our links is clicked. A web page could make one too,
   * so this must never do more than open something.
   */
  async handleUri(uri: vscode.Uri): Promise<void> {
    try {
      const target = parseLink(`#lexful:${uri.path.replace(/^\/open\//, "").replace("/", ":")}`);
      if (!target) {
        throw new Error("This link isn't one the Lexful extension understands.");
      }
      await this.open(target);
    } catch (error) {
      void vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
    }
  }

  private async open(target: LinkTarget): Promise<void> {
    const api = await this.session.getApi();
    if (!api) {
      throw new Error("Sign in to Lexful to open this link.");
    }

    // Only documents open in VS Code. Anything else, like a contact, opens in the browser.
    if (target.type !== "system.document") {
      const url = await api.getAssetPage(target.type, target.id);
      if (!url) {
        throw new Error("Lexful didn't give a web address for this link.");
      }
      await vscode.env.openExternal(vscode.Uri.parse(url));
      return;
    }

    const isTarget = ({ id }: { id: string }) => id.toLowerCase() === target.id.toLowerCase();
    // If it isn't in the list we have, it might be new, so check Lexful before giving up.
    const document = (await this.list.get()).find(isTarget) ?? (await this.list.reload()).find(isTarget);
    if (!document) {
      throw new Error("The linked document was deleted, or you don't have access to it.");
    }
    await this.openDocument(toUri(document));
  }

  private toAddress({ type, id }: LinkTarget): vscode.Uri {
    return vscode.Uri.from({ scheme: vscode.env.uriScheme, authority: this.extensionId, path: `/open/${type}/${id}` });
  }
}
