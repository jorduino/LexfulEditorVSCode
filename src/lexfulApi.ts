import { detectImageType, parseImageAddress } from "./imageAddress";
import type { DocumentSummary, LexfulDocument } from "./types";

const BASE_URL = "https://api.us.lexful.app/v1";
const LIST_PAGE_SIZE = 100;
const TEXT_PAGE_SIZE = 25; // Smaller, because these pages include each document's text.
const PARALLEL_REQUESTS = 5;
const REQUEST_TIMEOUT_MS = 20_000;
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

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
  private signingIn: Promise<string> | undefined;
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
    const body = await this.send<{ jwt?: string }>(
      `${this.baseUrl}/auth/token`,
      {
        method: "POST",
        headers: { "X-Account-ID": accountId, "Content-Type": "application/json" },
        body: JSON.stringify({ id: keyId, secret: keySecret }),
      },
      readJson,
    );
    if (!body.jwt) {
      // List the field names only. The values could be secret.
      const fields = Object.keys(body).join(", ");
      throw new LexfulApiError(`Lexful's sign-in response had no "jwt" field. It had: ${fields}`, 200);
    }
    this.token = { value: body.jwt, expiresAt: Date.now() + TOKEN_LIFETIME_MS };
    return body.jwt;
  }

  /** Every document in the account, without its text. */
  async listDocuments(): Promise<DocumentSummary[]> {
    const documents: DocumentSummary[] = [];
    for await (const page of this.pages<DocumentSummary>(LIST_PAGE_SIZE)) {
      documents.push(...page.items);
    }
    return documents;
  }

  /** Archived documents, most recently archived first. */
  async listArchivedDocuments(): Promise<DocumentSummary[]> {
    const documents: DocumentSummary[] = [];
    for await (const page of this.pages<DocumentSummary>(LIST_PAGE_SIZE, "&include_deleted=true")) {
      documents.push(...page.items.filter((document) => document.deleted_at));
    }
    return documents.sort((a, b) => (b.deleted_at ?? "").localeCompare(a.deleted_at ?? ""));
  }

  /** Documents with their text, a batch at a time. Leave out the organization to get all of them. */
  async *readDocuments(organizationId?: string): AsyncGenerator<{ documents: LexfulDocument[]; total: number }> {
    const filter = organizationId ? `&organization_id=${encodeURIComponent(organizationId)}` : "";
    for await (const { items, total } of this.pages<DocumentSummary & { content?: string | null }>(
      TEXT_PAGE_SIZE,
      `&fields=*${filter}`, // Lists leave the text out unless you ask for every field.
    )) {
      const hasText = items.some((item) => typeof item.content === "string");
      yield {
        documents: hasText
          ? items.map((item) => ({ ...item, content: item.content ?? "" }))
          : await this.readOneByOne(items),
        total,
      };
    }
  }

  /** The slower way, in case a list comes back without any text. */
  private async readOneByOne(items: DocumentSummary[]): Promise<LexfulDocument[]> {
    const documents: LexfulDocument[] = [];
    for (let start = 0; start < items.length; start += PARALLEL_REQUESTS) {
      const batch = items.slice(start, start + PARALLEL_REQUESTS);
      documents.push(...(await Promise.all(batch.map((item) => this.getDocument(item.id)))));
    }
    return documents.map((document) => ({ ...document, content: document.content ?? "" }));
  }

  private async *pages<T>(pageSize: number, extra = ""): AsyncGenerator<Page<T>> {
    let offset = 0;
    let total = Infinity;
    while (offset < total) {
      const page = await this.get<Page<T>>(
        `/assets/system.document?limit=${pageSize}&offset=${offset}&sort=created_at&order=ASC${extra}`,
      );
      if (page.items.length === 0) {
        return; // Documents were deleted while we were paging.
      }
      yield page;
      offset += page.items.length;
      total = page.total;
    }
  }

  getDocument(id: string): Promise<LexfulDocument> {
    return this.get(`/assets/system.document/${encodeURIComponent(id)}`);
  }

  /** The web page for anything in Lexful, such as a contact. */
  async getAssetPage(type: string, id: string): Promise<string | undefined> {
    const asset = await this.get<{ metadata?: { app_url?: string } }>(
      `/assets/${encodeURIComponent(type)}/${encodeURIComponent(id)}`,
    );
    return asset.metadata?.app_url;
  }

  /** Replaces a document's Markdown and leaves its other fields alone. */
  async updateContent(id: string, content: string): Promise<void> {
    await this.call(`/assets/system.document/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content }),
    });
  }

  isImageAddress(address: string): boolean {
    return parseImageAddress(address, this.baseUrl) !== undefined;
  }

  /** Downloads an image that a document links to. */
  async getImage(address: string): Promise<{ type: string; bytes: Uint8Array }> {
    const image = parseImageAddress(address, this.baseUrl);
    if (!image) {
      throw new LexfulApiError("This isn't a Lexful image.", 0);
    }

    let bytes: Uint8Array;
    try {
      bytes = await this.downloadAttachment(image.documentId, image.fileId);
    } catch (error) {
      this.log(`Trying the image's own address instead. ${error instanceof Error ? error.message : error}`);
      bytes = await this.call(address.slice(this.baseUrl.length), {}, readImage);
    }

    const type = detectImageType(bytes);
    if (!type) {
      throw new LexfulApiError("The file isn't a type of image the preview can show.", 0);
    }
    return { type, bytes };
  }

  /** Asks Lexful for a temporary link to the file, then downloads it from there. */
  private async downloadAttachment(documentId: string | undefined, fileId: string): Promise<Uint8Array> {
    if (!documentId) {
      throw new LexfulApiError("The image address doesn't say which document it belongs to.", 0);
    }
    const { presignedDownloadUrl } = await this.get<{ presignedDownloadUrl: string }>(
      `/assets/system.document/${documentId}/files/${fileId}/download`,
    );
    // The link works for anyone who has it, so it's kept out of the log, and it goes to
    // a storage server that shouldn't get our token.
    return this.send(presignedDownloadUrl, {}, readImage, "GET (temporary image link)");
  }

  /**
   * Archives one document. This is Lexful's bulk call with a single id in it, because
   * that's the one Lexful describes as archiving.
   */
  async archiveDocument(id: string): Promise<void> {
    await this.sendIds("DELETE", "/assets/system.document", id);
  }

  async restoreDocument(id: string): Promise<void> {
    await this.sendIds("POST", "/assets/system.document/restore", id);
  }

  private async sendIds(method: string, path: string, id: string): Promise<void> {
    const init = { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify([id]) };
    await this.call(path, init, ignoreAnswer);
  }

  private get<T>(path: string): Promise<T> {
    return this.call(path, {});
  }

  private async call<T>(path: string, init: RequestInit, read: Reader<T> = readJson): Promise<T> {
    try {
      return await this.callWithToken(path, init, read);
    } catch (error) {
      if (!(error instanceof LexfulApiError) || error.status !== 401) {
        throw error;
      }
      // Lexful rejected the token early. Get a new one and try once more.
      this.token = undefined;
      return this.callWithToken(path, init, read);
    }
  }

  private async getToken(): Promise<string> {
    if (this.token && this.token.expiresAt > Date.now()) {
      return this.token.value;
    }
    // Requests that start together share one sign-in.
    this.signingIn ??= this.authenticate().finally(() => (this.signingIn = undefined));
    return this.signingIn;
  }

  private async callWithToken<T>(path: string, init: RequestInit, read: Reader<T>): Promise<T> {
    const token = await this.getToken();
    const headers = { ...init.headers, "X-Account-ID": this.credentials.accountId, Authorization: `Bearer ${token}` };
    return this.send(this.baseUrl + path, { ...init, headers }, read);
  }

  /** Sends one request, logs how it went, and gives up if it takes too long. */
  private async send<T>(
    url: string,
    init: RequestInit,
    read: Reader<T>,
    // Log the address and the outcome only. Headers and bodies hold secrets and client data.
    name = `${init.method ?? "GET"} ${url.slice(this.baseUrl.length)}`,
  ): Promise<T> {
    const startedAt = Date.now();
    this.log(`${name}: started`);
    try {
      const result = await this.withDeadline((signal) => this.request(url, { ...init, signal }, read));
      this.log(`${name}: OK after ${Date.now() - startedAt} ms`);
      return result;
    } catch (error) {
      this.log(`${name}: failed after ${Date.now() - startedAt} ms. ${error instanceof Error ? error.message : error}`);
      throw error;
    }
  }

  /**
   * Not every version of fetch stops when it's told to (see directFetch.ts),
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

  private async request<T>(url: string, init: RequestInit, read: Reader<T>): Promise<T> {
    let response: Response;
    try {
      response = await this.fetch(url, init);
    } catch (error) {
      // fetch usually just says "fetch failed" and keeps the real reason in `cause`.
      const reason = error instanceof Error ? (error.cause ?? error) : error;
      throw new LexfulApiError(`Couldn't reach Lexful: ${reason instanceof Error ? reason.message : reason}`, 0);
    }
    if (!response.ok) {
      const body = (await response.json().catch(() => undefined)) as { message?: string } | undefined;
      throw new LexfulApiError(`Lexful returned ${response.status}: ${body?.message ?? response.statusText}`, response.status);
    }
    return read(response);
  }
}

type Reader<T> = (response: Response) => Promise<T>;

async function readJson<T>(response: Response): Promise<T> {
  try {
    return (await response.json()) as T;
  } catch {
    throw new LexfulApiError("Lexful's answer wasn't valid JSON.", response.status);
  }
}

/** For requests that succeed without sending anything back. */
async function ignoreAnswer(response: Response): Promise<void> {
  await response.body?.cancel();
}

async function readImage(response: Response): Promise<Uint8Array> {
  const tooBig = new LexfulApiError(`It's bigger than ${MAX_IMAGE_BYTES / 1024 / 1024} MB.`, 0);
  if (Number(response.headers.get("content-length")) > MAX_IMAGE_BYTES) {
    throw tooBig;
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length > MAX_IMAGE_BYTES) {
    throw tooBig;
  }
  return bytes;
}
