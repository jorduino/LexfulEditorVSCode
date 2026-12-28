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
