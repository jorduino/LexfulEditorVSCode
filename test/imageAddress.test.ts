import assert from "node:assert/strict";
import { test } from "node:test";
import { detectImageType, parseImageAddress } from "../src/imageAddress";

const BASE = "https://api.us.lexful.app/v1";
const FILE = "11111111-1111-7111-8111-111111111111";
const DOC = "22222222-2222-7222-8222-222222222222";

test("reads a Lexful image address", () => {
  assert.deepEqual(parseImageAddress(`${BASE}/files/${FILE}?e=${DOC}&a=x`, BASE), { fileId: FILE, documentId: DOC });
  assert.deepEqual(parseImageAddress(`${BASE}/files/${FILE}`, BASE), { fileId: FILE, documentId: undefined });
});

test("never matches an address that shouldn't get a sign-in token", () => {
  for (const address of [
    `https://evil.example/v1/files/${FILE}?e=${DOC}`,
    `https://api.us.lexful.app.evil.example/v1/files/${FILE}`,
    `https://api.us.lexful.app@evil.example/v1/files/${FILE}`,
    `https://user:pass@api.us.lexful.app/v1/files/${FILE}`,
    `http://api.us.lexful.app/v1/files/${FILE}`,
    `${BASE}/files/${FILE}/../../organizations`,
    `${BASE}/files/not-an-id`,
    `${BASE}/organizations`,
    "images/local.png",
    "",
  ]) {
    assert.equal(parseImageAddress(address, BASE), undefined, address);
  }
});

test("ignores a document id that isn't an id", () => {
  assert.equal(parseImageAddress(`${BASE}/files/${FILE}?e=../../x`, BASE)?.documentId, undefined);
});

test("recognizes images by their first bytes", () => {
  assert.equal(detectImageType(Buffer.from("\x89PNG\r\n\x1a\n", "latin1")), "image/png");
  assert.equal(detectImageType(Buffer.from("RIFF1234WEBP", "latin1")), "image/webp");
  assert.equal(detectImageType(Buffer.from("<html>")), undefined);
});
