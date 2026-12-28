import type { DocumentSummary, LexfulDocument } from "./types";

const BASE_URL = "https://api.us.lexful.app/v1";
const PAGE_SIZE = 100;
const REQUEST_TIMEOUT_MS = 20_000;

// Lexful tokens last 60 minutes. Renew early so one can't expire mid-request.
const TOKEN_LIFETIME_MS = 55 * 60 * 1000;

export interface Credentials {
  accountId: string;
  keyId: string;
  keySecret: string;
}

export interface LexfulApiOptions {
  fetch?: typeof globalThis.fetch;
  log?: (message: string) => void;
  baseUrl?: string;
  timeoutMs?: number;
}

interface Page<T> {
  items: T[];
  total: number;
}

export class LexfulApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "LexfulApiError";
  }
}

/** Every request to Lexful goes through here. Nothing in this file knows about VS Code. */
export class LexfulApi {
  private token: { value: string; expiresAt: number } | undefined;
  private readonly fetch: typeof globalThis.fetch;
  private readonly log: (message: string) => void;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;

  constructor(
    private readonly credentials: Credentials,
    options: LexfulApiOptions = {},
  ) {
    this.fetch = options.fetch ?? globalThis.fetch;
    this.log = options.log ?? (() => {});
    this.baseUrl = options.baseUrl ?? BASE_URL;
    this.timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;
  }

  /** Trades the API key for a short-lived token. Also a quick way to check that the key works. */
  async authenticate(): Promise<string> {
    const { accountId, keyId, keySecret } = this.credentials;
    const body = await this.send<{ jwt?: string }>("/auth/token", {
      method: "POST",
      headers: { "X-Account-ID": accountId, "Content-Type": "application/json" },
      body: JSON.stringify({ id: keyId, secret: keySecret }),
    });
    if (!body.jwt) {
      // List the field names only. The values could be secret.
      const fields = Object.keys(body).join(", ");
      throw new LexfulApiError(`Lexful's sign-in response had no "jwt" field. It had: ${fields}`, 200);
    }
    this.token = { value: body.jwt, expiresAt: Date.now() + TOKEN_LIFETIME_MS };
    return body.jwt;
  }

  /** Every document in the account, however many pages that takes. */
  async listDocuments(): Promise<DocumentSummary[]> {
    const documents: DocumentSummary[] = [];
    let total = Infinity;

    while (documents.length < total) {
      const page = await this.get<Page<DocumentSummary>>(
        `/assets/system.document?limit=${PAGE_SIZE}&offset=${documents.length}&sort=created_at&order=ASC`,
      );
      if (page.items.length === 0) {
        break; // Documents were deleted while we were paging.
      }
      documents.push(...page.items);
      total = page.total;
    }
    return documents;
  }

  getDocument(id: string): Promise<LexfulDocument> {
    return this.get(`/assets/system.document/${encodeURIComponent(id)}`);
  }

  /** Replaces a document's Markdown and leaves its other fields alone. */
  async updateContent(id: string, content: string): Promise<void> {
    await this.call(`/assets/system.document/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content }),
    });
  }

  private get<T>(path: string): Promise<T> {
    return this.call(path, {});
  }

  private async call<T>(path: string, init: RequestInit): Promise<T> {
    try {
      return await this.callWithToken<T>(path, init);
    } catch (error) {
      if (!(error instanceof LexfulApiError) || error.status !== 401) {
        throw error;
      }
      // Lexful rejected the token early. Get a new one and try once more.
      this.token = undefined;
      return this.callWithToken<T>(path, init);
    }
  }

  private async callWithToken<T>(path: string, init: RequestInit): Promise<T> {
    const token =
      this.token && this.token.expiresAt > Date.now() ? this.token.value : await this.authenticate();
    return this.send<T>(path, {
      ...init,
      headers: { ...init.headers, "X-Account-ID": this.credentials.accountId, Authorization: `Bearer ${token}` },
    });
  }

  /** Sends one request, logs how it went, and gives up if it takes too long. */
  private async send<T>(path: string, init: RequestInit): Promise<T> {
    // Log the address and the outcome only. Headers and bodies hold secrets and client data.
    const name = `${init.method ?? "GET"} ${path}`;
    const startedAt = Date.now();
    this.log(`${name}: started`);
    try {
      const result = await this.withDeadline((signal) => this.request<T>(path, { ...init, signal }));
      this.log(`${name}: OK after ${Date.now() - startedAt} ms`);
      return result;
    } catch (error) {
      this.log(`${name}: failed after ${Date.now() - startedAt} ms. ${error instanceof Error ? error.message : error}`);
      throw error;
    }
  }

  /**
   * Not every version of fetch stops when it's told to (see directFetch in session.ts),
   * so stop waiting ourselves, whatever fetch does.
   */
  private async withDeadline<T>(run: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const controller = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new LexfulApiError(`Lexful didn't answer within ${this.timeoutMs / 1000} seconds.`, 0));
        controller.abort();
      }, this.timeoutMs);
    });
    try {
      return await Promise.race([run(controller.signal), deadline]);
    } finally {
      clearTimeout(timer);
    }
  }

  private async request<T>(path: string, init: RequestInit): Promise<T> {
    let response: Response;
    try {
      response = await this.fetch(this.baseUrl + path, init);
    } catch (error) {
      // fetch usually just says "fetch failed" and keeps the real reason in `cause`.
      const reason = error instanceof Error ? (error.cause ?? error) : error;
      throw new LexfulApiError(`Couldn't reach Lexful: ${reason instanceof Error ? reason.message : reason}`, 0);
    }
    if (!response.ok) {
      const body = (await response.json().catch(() => undefined)) as { message?: string } | undefined;
      throw new LexfulApiError(`Lexful returned ${response.status}: ${body?.message ?? response.statusText}`, response.status);
    }
    try {
      return (await response.json()) as T;
    } catch {
      throw new LexfulApiError("Lexful's answer wasn't valid JSON.", response.status);
    }
  }
}
