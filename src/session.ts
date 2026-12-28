import * as vscode from "vscode";
import { LexfulApi, type Credentials } from "./lexfulApi";

const SECRET_KEY = "lexful.credentials";

/** Remembers who is signed in. Credentials live in VS Code's secret storage, never in a file. */
export class Session {
  private api: LexfulApi | undefined;
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;

  constructor(
    private readonly secrets: vscode.SecretStorage,
    private readonly log: vscode.LogOutputChannel,
  ) {}

  /** The API client, or undefined when nobody is signed in. */
  async getApi(): Promise<LexfulApi | undefined> {
    if (!this.api) {
      const saved = await this.secrets.get(SECRET_KEY);
      if (saved) {
        this.api = this.createApi(JSON.parse(saved) as Credentials);
      }
    }
    return this.api;
  }

  isLexfulImage(address: string): boolean {
    return this.api?.isImageAddress(address) ?? false;
  }

  async signIn(): Promise<void> {
    const credentials = await askForCredentials();
    if (!credentials) {
      return; // The user pressed Escape.
    }

    const api = this.createApi(credentials);
    const token = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: "Signing in to Lexful…", cancellable: true },
      (_progress, cancellation) =>
        Promise.race([
          api.authenticate(),
          new Promise<undefined>((resolve) => cancellation.onCancellationRequested(() => resolve(undefined))),
        ]),
    );
    if (!token) {
      this.log.info("Sign-in cancelled");
      return;
    }

    // Only save the key once Lexful has accepted it.
    await this.secrets.store(SECRET_KEY, JSON.stringify(credentials));
    this.log.info("Signed in");
    this.api = api;
    this.changed.fire();
  }

  async signOut(): Promise<void> {
    await this.secrets.delete(SECRET_KEY);
    this.api = undefined;
    this.changed.fire();
  }

  private createApi(credentials: Credentials): LexfulApi {
    return new LexfulApi(credentials, { fetch: directFetch(), log: (message) => this.log.info(message) });
  }
}

/**
 * VS Code replaces `fetch` with a version that adds proxy and certificate support, and
 * on some machines that version hangs forever. VS Code keeps the original under this
 * undocumented name, so use it when it's there. The catch is that it won't work on a
 * network that can only reach the internet through a proxy.
 */
function directFetch(): typeof fetch {
  return (globalThis as { __vscodeOriginalFetch?: typeof fetch }).__vscodeOriginalFetch ?? fetch;
}

async function askForCredentials(): Promise<Credentials | undefined> {
  const accountId = await ask("Account ID", 1);
  const keyId = accountId && (await ask("API key ID", 2));
  const keySecret = keyId && (await ask("API key secret", 3, true));
  return accountId && keyId && keySecret ? { accountId, keyId, keySecret } : undefined;
}

async function ask(prompt: string, step: number, password = false): Promise<string | undefined> {
  const value = await vscode.window.showInputBox({
    title: `Sign in to Lexful (${step}/3)`,
    prompt,
    password,
    ignoreFocusOut: true, // Stay open while you copy the next value from your browser.
    validateInput: (text) => (text.trim() ? undefined : "This can't be empty."),
  });
  return value?.trim();
}
