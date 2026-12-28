import * as vscode from "vscode";
import { toUri } from "./documentUri";
import { groupByOrganization } from "./groupByOrganization";
import type { Session } from "./session";
import type { TreeNode } from "./types";

/** Tells VS Code what to draw in the sidebar. */
export class DocumentTree implements vscode.TreeDataProvider<TreeNode> {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;

  constructor(private readonly session: Session) {}

  /** Makes VS Code ask for everything again, starting from the top level. */
  refresh(): void {
    this.changed.fire();
  }

  /** Called with nothing for the top level, then with a row when someone expands it. */
  async getChildren(node?: TreeNode): Promise<TreeNode[]> {
    if (node) {
      return node.kind === "organization" ? node.documents : [];
    }

    const api = await this.session.getApi();
    if (!api) {
      return []; // An empty tree shows the Sign In button from package.json.
    }
    try {
      return groupByOrganization(await api.listDocuments());
    } catch (error) {
      void vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
      return [];
    }
  }

  /** Decides how one row looks and what clicking it does. */
  getTreeItem(node: TreeNode): vscode.TreeItem {
    if (node.kind === "organization") {
      const item = new vscode.TreeItem(node.name, vscode.TreeItemCollapsibleState.Collapsed);
      item.id = node.id;
      item.description = String(node.documents.length);
      item.iconPath = new vscode.ThemeIcon("organization");
      return item;
    }

    const { document } = node;
    const item = new vscode.TreeItem(document.name, vscode.TreeItemCollapsibleState.None);
    item.id = document.id;
    item.tooltip = `${document.name}\nUpdated ${new Date(document.updated_at).toLocaleString()}`;
    item.iconPath = new vscode.ThemeIcon("markdown");
    item.contextValue = "document"; // package.json uses this to show the Open in Lexful button.
    item.command = { command: "lexful.openDocument", title: "Open Document", arguments: [toUri(document)] };
    return item;
  }
}
