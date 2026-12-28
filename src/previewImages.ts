import type MarkdownIt from "markdown-it";
import * as vscode from "vscode";
import { SCHEME } from "./documentUri";
import type { Session } from "./session";

type Image = { state: "loading" } | { state: "ready"; dataUri: string } | { state: "failed"; reason: string; at: number };

const RETRY_AFTER_MS = 30_000;

/**
 * Lexful's images need you to be signed in, and the Markdown preview can't do that.
 * So we download them and give the preview a copy. The document's text never changes.
 */
export class PreviewImages {
  /** Keyed by the image's address. Kept in memory only, never written to disk. */
  private readonly images = new Map<string, Image>();
  private refreshTimer: NodeJS.Timeout | undefined;

  constructor(private readonly session: Session) {}

  register(): vscode.Disposable {
    return vscode.Disposable.from(
      this.session.onDidChange(() => {
        this.images.clear();
        this.refreshPreview();
      }),
      vscode.workspace.onDidCloseTextDocument(() => {
        if (!vscode.workspace.textDocuments.some((document) => document.uri.scheme === SCHEME)) {
          this.images.clear();
        }
      }),
      new vscode.Disposable(() => clearTimeout(this.refreshTimer)),
    );
  }

  /** VS Code calls this to let us change how its Markdown preview draws things. */
  extendMarkdownIt(markdown: MarkdownIt): MarkdownIt {
    const drawImage = markdown.renderer.rules.image;

    markdown.renderer.rules.image = (tokens, index, options, env, self) => {
      const draw = () =>
        drawImage ? drawImage(tokens, index, options, env, self) : self.renderToken(tokens, index, options);

      const token = tokens[index];
      const address = token?.attrGet("data-src") ?? token?.attrGet("src");
      const documentUri = env?.currentDocument as vscode.Uri | undefined;
      if (!token || !address || documentUri?.scheme !== SCHEME || !this.session.isLexfulImage(address)) {
        return draw();
      }

      const image = this.get(address);
      if (image.state === "loading") {
        return "<em>Loading image…</em>";
      }
      if (image.state === "failed") {
        return `<em>Couldn't load this image. ${markdown.utils.escapeHtml(image.reason)}</em>`;
      }

      // VS Code reuses tokens between refreshes, so put the original address back afterwards.
      const original = token.attrGet("src") ?? address;
      token.attrSet("src", image.dataUri);
      try {
        return draw();
      } finally {
        token.attrSet("src", original);
      }
    };
    return markdown;
  }

  /** Returns what we have straight away, and starts a download if there's nothing yet. */
  private get(address: string): Image {
    const known = this.images.get(address);
    if (known && !(known.state === "failed" && Date.now() - known.at > RETRY_AFTER_MS)) {
      return known;
    }
    const loading: Image = { state: "loading" };
    this.images.set(address, loading);
    void this.download(address).then((image) => {
      // Skip this if the images were cleared while it was downloading.
      if (this.images.get(address) === loading) {
        this.images.set(address, image);
        this.refreshPreview();
      }
    });
    return loading;
  }

  private async download(address: string): Promise<Image> {
    try {
      const api = await this.session.getApi();
      if (!api) {
        throw new Error("Sign in to Lexful first.");
      }
      const { type, bytes } = await api.getImage(address);
      return { state: "ready", dataUri: `data:${type};base64,${Buffer.from(bytes).toString("base64")}` };
    } catch (error) {
      return { state: "failed", reason: error instanceof Error ? error.message : String(error), at: Date.now() };
    }
  }

  /** Waits a moment first, so several images arriving together only cause one refresh. */
  private refreshPreview(): void {
    clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => void vscode.commands.executeCommand("markdown.preview.refresh"), 100);
  }
}
