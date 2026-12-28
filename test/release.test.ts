import assert from "node:assert/strict";
import { test } from "node:test";
import { findUpdate, isNewer } from "../src/release";

const DOWNLOADS = "https://github.com/someone/repo/releases/download/";
const HASH = "a".repeat(64);
const release = (asset = {}) => ({
  tag_name: "v0.7.10",
  html_url: "https://github.com/someone/repo/releases/tag/v0.7.10",
  assets: [{ name: "x.vsix", browser_download_url: `${DOWNLOADS}v0.7.10/x.vsix`, digest: `sha256:${HASH}`, ...asset }],
});

test("compares versions as numbers", () => {
  assert.equal(isNewer("0.7.10", "0.7.9"), true);
  assert.equal(isNewer("1.0.0", "0.9.9"), true);
  assert.equal(isNewer("0.7.9", "0.7.10"), false);
  assert.equal(isNewer("0.7.9", "0.7.9"), false);
  assert.equal(isNewer("nonsense", "0.7.9"), false);
});

test("finds a newer version", () => {
  assert.equal(findUpdate(release(), "0.7.9", DOWNLOADS)?.sha256, HASH);
  assert.equal(findUpdate(release(), "0.7.10", DOWNLOADS), undefined);
});

test("refuses a file it can't check, or one from somewhere else", () => {
  assert.throws(() => findUpdate(release({ digest: null }), "0.7.9", DOWNLOADS), /can't be checked/);
  assert.throws(() => findUpdate(release({ name: "x.zip" }), "0.7.9", DOWNLOADS), /can't be checked/);
  assert.throws(
    () => findUpdate(release({ browser_download_url: "https://evil.example/x.vsix" }), "0.7.9", DOWNLOADS),
    /can't be checked/,
  );
});
