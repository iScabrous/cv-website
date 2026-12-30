import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

import worker from "../../worker.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..");

function stripJsonComments(raw) {
  return raw
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
}

test("wrangler.jsonc is valid JSONC and points to existing worker and assets", () => {
  const raw = fs.readFileSync(path.join(REPO_ROOT, "wrangler.jsonc"), "utf8");
  const cfg = JSON.parse(stripJsonComments(raw));

  assert.equal(cfg.name, "cv-website");
  assert.equal(cfg.main, "worker.js");
  assert.ok(fs.existsSync(path.join(REPO_ROOT, cfg.main)), "main worker file must exist");
  assert.equal(cfg.assets?.binding, "ASSETS");
  assert.ok(
    fs.existsSync(path.join(REPO_ROOT, cfg.assets?.directory ?? "")),
    "assets.directory must exist"
  );
});

test(".assetsignore excludes internal repository and worker config files", () => {
  const entries = new Set(
    fs
      .readFileSync(path.join(REPO_ROOT, ".assetsignore"), "utf8")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("#"))
  );

  for (const required of [
    "worker.js",
    "wrangler.jsonc",
    "README.md",
    "AGENTS.md",
    ".git",
    ".github",
    ".gitignore",
    ".assetsignore"
  ]) {
    assert.ok(entries.has(required), `.assetsignore must include '${required}'`);
  }
});

test("script.js parses cleanly and matching DOM IDs exist in index.html", () => {
  const scriptSrc = fs.readFileSync(path.join(REPO_ROOT, "script.js"), "utf8");
  assert.doesNotThrow(() => new vm.Script(scriptSrc, { filename: "script.js" }));

  const html = fs.readFileSync(path.join(REPO_ROOT, "index.html"), "utf8");
  for (const id of ["mail-link", "mail-text", "lab-status-badge"]) {
    assert.match(html, new RegExp(`id=["']${id}["']`), `index.html missing #${id}`);
  }
});

test("index.html local asset references match exact case-sensitive filenames", () => {
  const html = fs.readFileSync(path.join(REPO_ROOT, "index.html"), "utf8");
  const rootEntries = new Set(fs.readdirSync(REPO_ROOT));
  const workerRoutes = new Set(["/api/status-badge", "/status-badge.svg"]);

  const attrRegex = /\b(?:src|href)=["']([^"']+)["']/g;
  const checked = [];
  for (const match of html.matchAll(attrRegex)) {
    const ref = match[1].trim();
    if (
      !ref ||
      ref.startsWith("#") ||
      ref.startsWith("http://") ||
      ref.startsWith("https://") ||
      ref.startsWith("mailto:") ||
      workerRoutes.has(ref)
    ) {
      continue;
    }
    const cleanRef = ref.replace(/^\.\//, "").split(/[?#]/)[0];
    checked.push(cleanRef);
    assert.ok(
      rootEntries.has(cleanRef),
      `Asset '${cleanRef}' referenced in index.html does not exist with exact casing`
    );
    const stat = fs.statSync(path.join(REPO_ROOT, cleanRef));
    assert.ok(stat.size > 0, `Asset '${cleanRef}' must not be empty`);
  }
  assert.ok(checked.length >= 6, "Expected to verify multiple local assets in index.html");
});

test("_headers defines baseline browser security headers", () => {
  const headersRaw = fs.readFileSync(path.join(REPO_ROOT, "_headers"), "utf8");
  for (const headerName of [
    "Strict-Transport-Security:",
    "X-Content-Type-Options: nosniff",
    "X-Frame-Options: DENY",
    "Referrer-Policy:",
    "Content-Security-Policy:"
  ]) {
    assert.ok(headersRaw.includes(headerName), `_headers missing '${headerName}'`);
  }
});

test("worker.js delegates non-badge requests to ASSETS binding", async () => {
  let forwardedUrl = null;
  const env = {
    ASSETS: {
      async fetch(req) {
        forwardedUrl = req.url;
        return new Response("static-ok", { status: 200 });
      }
    }
  };

  const res = await worker.fetch(new Request("https://cv.nico-core.de/"), env);
  assert.equal(res.status, 200);
  assert.equal(await res.text(), "static-ok");
  assert.equal(forwardedUrl, "https://cv.nico-core.de/");
});

test("worker.js proxies valid upstream SVG badge and forwards secret header", async (t) => {
  let seenHeaders = null;
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    seenHeaders = init?.headers ?? {};
    return new Response('<svg xmlns="http://www.w3.org/2000/svg"><text>LIVE</text></svg>', {
      status: 200
    });
  });

  const env = {
    KUMA_BADGE_URL: "https://kuma.example.invalid/api/badge/1/status",
    KUMA_BADGE_SECRET: "unit-test-secret",
    ASSETS: { async fetch() { throw new Error("should not hit ASSETS"); } }
  };

  const res = await worker.fetch(new Request("https://cv.nico-core.de/api/status-badge"), env);
  assert.equal(res.status, 200);
  assert.match(await res.text(), /<text>LIVE<\/text>/);
  assert.equal(res.headers.get("content-type"), "image/svg+xml; charset=utf-8");
  assert.equal(res.headers.get("cache-control"), "public, max-age=60, s-maxage=60");
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.equal(seenHeaders["X-Badge-Secret"], "unit-test-secret");
});

test("worker.js returns resilient fallback SVG when upstream errors or returns non-SVG", async (t) => {
  t.mock.method(globalThis, "fetch", async () => {
    return new Response("<html>502 Bad Gateway</html>", { status: 200 });
  });

  const env = {
    KUMA_BADGE_URL: "https://kuma.example.invalid/api/badge/1/status",
    ASSETS: { async fetch() { throw new Error("should not hit ASSETS"); } }
  };

  const res = await worker.fetch(new Request("https://cv.nico-core.de/status-badge.svg"), env);
  assert.equal(res.status, 200);
  const body = await res.text();
  assert.match(body, /aria-label="STATUS: UP"/);
  assert.equal(res.headers.get("cache-control"), "public, max-age=30");
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
});
