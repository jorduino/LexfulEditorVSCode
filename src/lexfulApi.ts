import type { DocumentSummary, LexfulDocument } from "./types";

const BASE_URL = "https://api.us.lexful.app/v1";
const PAGE_SIZE = 100;

// Lexful tokens last 60 minutes. Renew early so one can't expire mid-request.
const TOKEN_LIFETIME_MS = 55 * 60 * 1000;

export interface Credentials {
  accountId: string;
  keyId: string;
  keySecret: string;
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

  constructor(
    private readonly credentials: Credentials,
    private readonly baseUrl = BASE_URL,
  ) {}

  /** Trades the API key for a short-lived token. Also a quick way to check that the key works. */
  async authenticate(): Promise<string> {
    const { accountId, keyId, keySecret } = this.credentials;
    const response = await this.send("/auth/token", {
      method: "POST",
      headers: { "X-Account-ID": accountId, "Content-Type": "application/json" },
      body: JSON.stringify({ id: keyId, secret: keySecret }),
    });

    const body = (await response.json()) as { token?: string };
    if (!body.token) {
      // List the field names only. The values could be secret.
      const fields = Object.keys(body).join(", ");
      throw new LexfulApiError(`Lexful's sign-in response had no "token" field. It had: ${fields}`, response.status);
    }
    this.token = { value: body.token, expiresAt: Date.now() + TOKEN_LIFETIME_MS };
    return body.token;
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

  private async get<T>(path: string): Promise<T> {
    try {
      return await this.getWithToken<T>(path);
    } catch (error) {
      if (!(error instanceof LexfulApiError) || error.status !== 401) {
        throw error;
      }
      // Lexful rejected the token early. Get a new one and try once more.
      this.token = undefined;
      return this.getWithToken<T>(path);
    }
  }

  private async getWithToken<T>(path: string): Promise<T> {
    const token =
      this.token && this.token.expiresAt > Date.now() ? this.token.value : await this.authenticate();
    const response = await this.send(path, {
      headers: { "X-Account-ID": this.credentials.accountId, Authorization: `Bearer ${token}` },
    });
    return (await response.json()) as T;
  }

  private async send(path: string, init: RequestInit): Promise<Response> {
    let response: Response;
    try {
      response = await fetch(this.baseUrl + path, { ...init, signal: AbortSignal.timeout(30_000) });
    } catch (error) {
      throw new LexfulApiError(`Couldn't reach Lexful: ${error instanceof Error ? error.message : error}`, 0);
    }
    if (!response.ok) {
      const body = (await response.json().catch(() => undefined)) as { message?: string } | undefined;
      throw new LexfulApiError(`Lexful returned ${response.status}: ${body?.message ?? response.statusText}`, response.status);
    }
    return response;
  }
}
