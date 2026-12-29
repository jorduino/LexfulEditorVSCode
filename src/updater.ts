import { createHash } from "node:crypto";
import * as vscode from "vscode";
import { directFetch } from "./directFetch";
import { findUpdate, type GitHubRelease, type Update } from "./release";

const LATEST_RELEASE = "https://api.github.com/repos/jorduino/LexfulEditorVSCode/releases/latest";
const DOWNLOADS = "https://github.com/jorduino/LexfulEditorVSCode/releases/download/";

const LAST_CHECK = "lexful.lastUpdateCheck";
const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

/** Offers new versions from GitHub. It never installs one unless you click Update. */
export class Updater {
  private installedNow: string | undefined;
  private busy = false;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly log: vscode.LogOutputChannel,
  ) {}

  /** Checks about once a day while VS Code is open. */
  register(): vscode.Disposable {
    if (this.context.extensionMode !== vscode.ExtensionMode.Production) {
      return new vscode.Disposable(() => {}); // You're running it with F5.
    }
    void this.checkIfDue();
    const timer = setInterval(() => void this.checkIfDue(), HOUR_MS);
    return new vscode.Disposable(() => clearInterval(timer));
  }

  /** The Check for Updates command. Unlike the daily check, it always tells you the result. */
  async checkNow(): Promise<void> {
    if (this.context.extensionMode !== vscode.ExtensionMode.Production) {
      throw new Error("You're running this from the source code. Use git pull to update it.");
    }
    const update = await this.find();
    if (update) {
      await this.offer(update);
    } else {
      void vscode.window.showInformationMessage(`Lexful Editor ${this.installed} is the latest version.`);
    }
  }

  private get installed(): string {
    return this.installedNow ?? String(this.context.extension.packageJSON.version);
  }

  private async checkIfDue(): Promise<void> {
    const isOn = vscode.workspace.getConfiguration("lexful").get<boolean>("checkForUpdates");
    if (!isOn || Date.now() - this.context.globalState.get<number>(LAST_CHECK, 0) < DAY_MS) {
      return;
    }
    await this.context.globalState.update(LAST_CHECK, Date.now());
    try {
      const update = await this.find();
      if (update) {
        await this.offer(update);
      }
    } catch (error) {
      // You didn't ask for this check, so don't interrupt you when it fails.
      this.log.warn(`Update check failed: ${error instanceof Error ? error.message : error}`);
    }
  }

  private async find(): Promise<Update | undefined> {
    const response = await download(LATEST_RELEASE, 20_000);
    return findUpdate((await response.json()) as GitHubRelease, this.installed, DOWNLOADS);
  }

  private async offer(update: Update): Promise<void> {
    if (this.busy) {
      return;
    }
    this.busy = true;
    try {
      const install = "Update";
      const details = "What's New";
      const choice = await vscode.window.showInformationMessage(
        `Lexful Editor ${update.version} is available. You have ${this.installed}.`,
        install,
        details,
      );
      if (choice === details) {
        await vscode.env.openExternal(vscode.Uri.parse(update.page));
      } else if (choice === install) {
        await this.installOrExplain(update);
      }
    } finally {
      this.busy = false;
    }
  }

  /** If installing goes wrong, the way to update by hand is one click away. */
  private async installOrExplain(update: Update): Promise<void> {
    try {
      await this.install(update);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.log.error(`Update to ${update.version} failed: ${reason}`);
      const open = "Open Download Page";
      const choice = await vscode.window.showErrorMessage(`Couldn't install the update. ${reason}`, open);
      if (choice === open) {
        await vscode.env.openExternal(vscode.Uri.parse(update.page));
      }
    }
  }

  private async install(update: Update): Promise<void> {
    await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: `Updating Lexful Editor to ${update.version}…` },
      async () => {
        const response = await download(update.download, 120_000);
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (createHash("sha256").update(bytes).digest("hex") !== update.sha256) {
          throw new Error("The downloaded update doesn't match the one on GitHub, so it wasn't installed.");
        }

        // VS Code only installs from file: addresses, but the desktop app gives this
        // folder a different kind. Both point to the same place.
        const folder = vscode.Uri.file(this.context.globalStorageUri.fsPath);
        const file = vscode.Uri.joinPath(folder, `lexful-editor-${update.version}.vsix`);
        await vscode.workspace.fs.createDirectory(folder);
        await vscode.workspace.fs.writeFile(file, bytes);
        try {
          await vscode.commands.executeCommand("workbench.extensions.installExtension", file);
        } finally {
          await vscode.workspace.fs.delete(file);
        }
      },
    );
    this.installedNow = update.version;
    this.log.info(`Updated to ${update.version}`);
    void this.offerReload(update.version);
  }

  private async offerReload(version: string): Promise<void> {
    const reload = "Reload Window";
    const choice = await vscode.window.showInformationMessage(
      `Lexful Editor ${version} is installed. Reload VS Code to start using it.`,
      reload,
    );
    if (choice === reload) {
      await vscode.commands.executeCommand("workbench.action.reloadWindow");
    }
  }
}

async function download(url: string, timeoutMs: number): Promise<Response> {
  const response = await directFetch()(url, {
    headers: { "User-Agent": "lexful-editor" },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    throw new Error(`Couldn't get the update from GitHub (error ${response.status}). Try again later.`);
  }
  return response;
}
