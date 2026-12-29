import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { test, type TestContext } from "node:test";
import { LexfulApi } from "../src/lexfulApi";

const credentials = { accountId: "fake-account", keyId: "fake-id", keySecret: "fake-secret" };

/** Starts a pretend Lexful on this computer, so tests never touch the real one. */
async function fakeLexful(t: TestContext, handle: (url: URL, request: IncomingMessage, body: string) => { status?: number; body: unknown }) {
  const requests: string[] = [];
  const log: string[] = [];
  const server = createServer(async (request: IncomingMessage, response: ServerResponse) => {
    let sent = "";
    for await (const chunk of request) {
      sent += chunk;
    }
    const url = new URL(request.url ?? "/", "http://localhost");
    requests.push(`${request.method} ${url.pathname}`);
    const { status = 200, body } = handle(url, request, sent);
    response.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const { port } = server.address() as AddressInfo;
  return { api: new LexfulApi(credentials, { log: (line) => log.push(line), baseUrl: `http://127.0.0.1:${port}` }), requests, log };
}

test("loads every page and signs in only once", async (t) => {
  const all = Array.from({ length: 250 }, (_, index) => ({ id: String(index) }));
  const { api, requests } = await fakeLexful(t, (url, request) => {
    if (url.pathname === "/auth/token") {
      return { body: { jwt: "good" } };
    }
    assert.equal(request.headers.authorization, "Bearer good");
    assert.equal(request.headers["x-account-id"], "fake-account");
    const offset = Number(url.searchParams.get("offset"));
    const limit = Number(url.searchParams.get("limit"));
    return { body: { items: all.slice(offset, offset + limit), total: all.length } };
  });

  assert.deepEqual(await api.listDocuments(), all);
  assert.equal(requests.filter((request) => request === "POST /auth/token").length, 1);
  assert.equal(requests.length, 4);
});

test("gets a new token when Lexful rejects the old one", async (t) => {
  let issued = 0;
  const { api } = await fakeLexful(t, (url, request) => {
    if (url.pathname === "/auth/token") {
      return { body: { jwt: `token-${++issued}` } };
    }
    return request.headers.authorization === "Bearer token-2"
      ? { body: { id: "1", content: "# Hi" } }
      : { status: 401, body: { message: "Unauthorized" } };
  });

  assert.equal((await api.getDocument("1")).content, "# Hi");
});

test("saves only the content", async (t) => {
  let received: unknown;
  const { api, requests } = await fakeLexful(t, (url, request, body) => {
    if (url.pathname === "/auth/token") {
      return { body: { jwt: "good" } };
    }
    received = JSON.parse(body);
    assert.equal(request.headers["content-type"], "application/json");
    assert.equal(request.headers.authorization, "Bearer good");
    return { body: { id: "1" } };
  });
  await api.updateContent("1", "# Héllo\n\n&nbsp;");

  assert.deepEqual(received, { content: "# Héllo\n\n&nbsp;" });
  assert.equal(requests.at(-1), "PATCH /assets/system.document/1");
});

for (const listHasText of [true, false]) {
  test(`reads documents ${listHasText ? "straight from the list" : "one by one when the list has no text"}`, async (t) => {
    const all = Array.from({ length: 30 }, (_, index) => ({ id: String(index), content: index === 3 ? null : `text ${index}` }));
    const { api, requests } = await fakeLexful(t, (url) => {
      if (url.pathname === "/auth/token") {
        return { body: { jwt: "good" } };
      }
      const id = url.pathname.split("/")[3];
      if (id) {
        return { body: all[Number(id)] };
      }
      assert.equal(url.searchParams.get("fields"), "*");
      assert.equal(url.searchParams.get("organization_id"), "org-a");
      const offset = Number(url.searchParams.get("offset"));
      const items = all.slice(offset, offset + Number(url.searchParams.get("limit")));
      return { body: { items: listHasText ? items : items.map(({ id }) => ({ id })), total: all.length } };
    });

    const texts: string[] = [];
    for await (const { documents, total } of api.readDocuments("org-a")) {
      assert.equal(total, 30);
      texts.push(...documents.map((document) => document.content));
    }
    assert.deepEqual(texts, all.map((document) => document.content ?? ""));
    assert.equal(requests.length, listHasText ? 3 : 33);
  });
}

test("shares one sign-in between requests that start together", async (t) => {
  const { api, requests } = await fakeLexful(t, (url) =>
    url.pathname === "/auth/token" ? { body: { jwt: "good" } } : { body: { id: "1", content: "" } },
  );
  await Promise.all([api.getDocument("1"), api.getDocument("2")]);

  assert.equal(requests.filter((request) => request === "POST /auth/token").length, 1);
});

test("archives and restores exactly one document", async (t) => {
  const sent: string[] = [];
  const { api } = await fakeLexful(t, (url, request, body) => {
    if (url.pathname === "/auth/token") {
      return { body: { jwt: "good" } };
    }
    sent.push(`${request.method} ${url.pathname} ${body}`);
    return { status: 204, body: undefined };
  });
  await api.archiveDocument("doc-1");
  await api.restoreDocument("doc-1");

  assert.deepEqual(sent, [
    'DELETE /assets/system.document ["doc-1"]',
    'POST /assets/system.document/restore ["doc-1"]',
  ]);
});

test("lists only archived documents, newest first", async (t) => {
  const items = [{ id: "live", deleted_at: null }, { id: "old", deleted_at: "2026-01-01" }, { id: "new", deleted_at: "2026-02-01" }];
  const { api } = await fakeLexful(t, (url) => {
    if (url.pathname === "/auth/token") {
      return { body: { jwt: "good" } };
    }
    assert.equal(url.searchParams.get("include_deleted"), "true");
    return { body: { items, total: items.length } };
  });

  assert.deepEqual((await api.listArchivedDocuments()).map((document) => document.id), ["new", "old"]);
});

test("gives up after one retry", async (t) => {
  const { api, requests } = await fakeLexful(t, (url) =>
    url.pathname === "/auth/token" ? { body: { jwt: "bad" } } : { status: 401, body: { message: "Unauthorized" } },
  );

  await assert.rejects(api.getDocument("1"), /Lexful returned 401: Unauthorized/);
  assert.equal(requests.length, 4);
});

test("names the fields it got when the token is missing, but not their values", async (t) => {
  const { api } = await fakeLexful(t, () => ({ body: { accessToken: "do-not-print" } }));

  await assert.rejects(api.authenticate(), (error: Error) => {
    assert.match(error.message, /accessToken/);
    assert.doesNotMatch(error.message, /do-not-print/);
    return true;
  });
});

test("gives up even when fetch ignores being told to stop", async () => {
  const api = new LexfulApi(credentials, { fetch: () => new Promise(() => {}), timeoutMs: 50 });

  await assert.rejects(api.authenticate(), /didn't answer within/);
});

test("logs requests without secrets or document text", async (t) => {
  const { api, log } = await fakeLexful(t, (url) =>
    url.pathname === "/auth/token" ? { body: { jwt: "private-token" } } : { body: { id: "1", content: "private-text" } },
  );
  await api.getDocument("1");

  const text = log.join("\n");
  assert.match(text, /GET \/assets\/system.document\/1: OK/);
  assert.doesNotMatch(text, /private-token|private-text|fake-account|fake-id|fake-secret/);
});

const FILE_ID = "11111111-1111-7111-8111-111111111111";
const DOCUMENT_ID = "22222222-2222-7222-8222-222222222222";
const PNG = Buffer.from("\x89PNG\r\n\x1a\nrest", "latin1");

/** A pretend Lexful whose storage server is a separate address, like the real one. */
function fakeFiles(documentedRouteWorks: boolean) {
  const log: string[] = [];
  const tokensSeenByStorage: (string | null)[] = [];
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const fetch = async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    const authorization = new Headers(init?.headers).get("authorization");
    if (url.endsWith("/auth/token")) return json({ jwt: "good" });
    if (url.startsWith("https://storage.example/")) {
      tokensSeenByStorage.push(authorization);
      return new Response(PNG);
    }
    assert.equal(authorization, "Bearer good");
    if (url.endsWith(`/assets/system.document/${DOCUMENT_ID}/files/${FILE_ID}/download`) && documentedRouteWorks) {
      return json({ presignedDownloadUrl: "https://storage.example/x?signature=private-link" });
    }
    return url.includes("/v1/files/") ? new Response(PNG) : json({ message: "Not found" }, 404);
  };
  const api = new LexfulApi(credentials, { fetch, log: (line) => log.push(line) });
  return { api, log, tokensSeenByStorage };
}

const IMAGE = `https://api.us.lexful.app/v1/files/${FILE_ID}?e=${DOCUMENT_ID}&a=x`;

test("downloads an image without leaking the token or the temporary link", async () => {
  const { api, log, tokensSeenByStorage } = fakeFiles(true);
  const image = await api.getImage(IMAGE);

  assert.equal(image.type, "image/png");
  assert.deepEqual(Buffer.from(image.bytes), PNG);
  assert.deepEqual(tokensSeenByStorage, [null]);
  assert.doesNotMatch(log.join("\n"), /private-link|storage\.example/);
});

test("falls back to the image's own address", async () => {
  const { api, tokensSeenByStorage } = fakeFiles(false);

  assert.equal((await api.getImage(IMAGE)).type, "image/png");
  assert.deepEqual(tokensSeenByStorage, []);
});

test("refuses to download from anywhere but Lexful", async () => {
  const { api } = fakeFiles(true);

  await assert.rejects(api.getImage(`https://evil.example/v1/files/${FILE_ID}`), /isn't a Lexful image/);
});
