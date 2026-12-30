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

function matchesIgnorePattern(entryName, pattern) {
  if (pattern.endsWith("*")) {
    return entryName.startsWith(pattern.slice(0, -1));
  }
  if (pattern.startsWith("*.")) {
    return entryName.endsWith(pattern.slice(1));
  }
  return entryName === pattern;
}

test("wrangler.jsonc is valid JSONC, omits unused nodejs_compat, and points to existing worker and assets", () => {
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
  assert.ok(
    !(cfg.compatibility_flags ?? []).includes("nodejs_compat"),
    "unused nodejs_compat flag should not be enabled"
  );
});

test(".assetsignore excludes internal/secret files and enforces an allowlist over repo root files", () => {
  const patterns = fs
    .readFileSync(path.join(REPO_ROOT, ".assetsignore"), "utf8")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));
  const entries = new Set(patterns);

  for (const required of [
    "worker.js",
    "wrangler.jsonc",
    "README.md",
    "AGENTS.md",
    ".dev.vars*",
    ".env*",
    ".wrangler",
    "node_modules",
    ".git",
    ".github",
    ".gitignore",
    ".assetsignore"
  ]) {
    assert.ok(entries.has(required), `.assetsignore must include '${required}'`);
  }

  const allowedPublicFiles = new Set(["_headers", "index.html", "styles.css", "script.js"]);
  for (const rootEntry of fs.readdirSync(REPO_ROOT)) {
    const isIgnored = patterns.some((p) => matchesIgnorePattern(rootEntry, p));
    if (isIgnored) {
      continue;
    }
    const isAllowedAsset = allowedPublicFiles.has(rootEntry) || rootEntry.endsWith(".png");
    assert.ok(
      isAllowedAsset,
      `Root entry '${rootEntry}' would be publicly deployed; add it to .assetsignore or allowlist`
    );
  }
});

test("script.js parses cleanly and matching DOM IDs and no-JS fallback exist in index.html", () => {
  const scriptSrc = fs.readFileSync(path.join(REPO_ROOT, "script.js"), "utf8");
  assert.doesNotThrow(() => new vm.Script(scriptSrc, { filename: "script.js" }));

  const html = fs.readFileSync(path.join(REPO_ROOT, "index.html"), "utf8");
  for (const id of ["mail-link", "mail-text", "lab-status-badge"]) {
    assert.match(html, new RegExp(`id=["']${id}["']`), `index.html missing #${id}`);
  }
  assert.doesNotMatch(html, /href=["']#["']/, "mail-link should not jump to top via bare href='#'");
  assert.doesNotMatch(html, /E-Mail laden\.\.\./, "mail-text should render a readable no-JS fallback");
});

test("index.html local assets exist with exact casing, explicit image dimensions, and semantic landmarks", () => {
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

  for (const imgTag of html.match(/<img\b[^>]*>/gi) ?? []) {
    assert.match(imgTag, /\bwidth=["']\d+["']/, `<img> missing explicit width: ${imgTag}`);
    assert.match(imgTag, /\bheight=["']\d+["']/, `<img> missing explicit height: ${imgTag}`);
  }

  for (const landmark of ["<header>", "<main>", "<footer>"]) {
    assert.ok(html.includes(landmark), `index.html missing semantic ${landmark} landmark`);
  }
  assert.ok(
    html.indexOf("<footer>") < html.lastIndexOf("</div>"),
    "<footer> must stay inside .container so wide viewports keep 900px alignment"
  );
  assert.match(html, /<link\s+rel=["']canonical["']\s+href=["']https:\/\/cv\.nico-core\.de\/["']>/);
  assert.match(html, /<meta\s+name=["']color-scheme["']\s+content=["']dark["']>/);
  assert.match(html, /<meta\s+property=["']og:image:width["']\s+content=["']1200["']>/);
});

test("styles.css defines dark color-scheme, responsive flex-wrap, forced-colors, and print rules", () => {
  const css = fs.readFileSync(path.join(REPO_ROOT, "styles.css"), "utf8");
  assert.match(css, /color-scheme:\s*dark;/);
  assert.match(css, /flex-shrink:\s*0;/);
  assert.match(css, /@media\s*\(forced-colors:\s*active\)/);
  assert.match(css, /@media\s+print\b/);
  assert.match(css, /break-inside:\s*avoid;/);
});

test("_headers defines hardened browser security and static cache headers", () => {
  const headersRaw = fs.readFileSync(path.join(REPO_ROOT, "_headers"), "utf8");
  for (const required of [
    "Strict-Transport-Security:",
    "X-Content-Type-Options: nosniff",
    "X-Frame-Options: DENY",
    "Referrer-Policy:",
    "Cross-Origin-Opener-Policy: same-origin",
    "X-Permitted-Cross-Domain-Policies: none",
    "Content-Security-Policy:",
    "connect-src 'none'",
    "Cache-Control: public, max-age=86400"
  ]) {
    assert.ok(headersRaw.includes(required), `_headers missing '${required}'`);
  }
  assert.ok(!headersRaw.includes("img-src 'self' data:"), "_headers should not allow unnecessary data: img-src");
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

test("worker.js rejects non-GET/HEAD methods on badge endpoints with 405", async () => {
  const env = {
    KUMA_BADGE_URL: "https://kuma.example.invalid/api/badge/1/status",
    ASSETS: { async fetch() { throw new Error("should not hit ASSETS"); } }
  };

  const res = await worker.fetch(
    new Request("https://cv.nico-core.de/api/status-badge", { method: "POST" }),
    env
  );
  assert.equal(res.status, 405);
  assert.equal(res.headers.get("allow"), "GET, HEAD");
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
});

test("worker.js proxies valid upstream SVG badge, blocks redirects, and omits wildcard CORS", async (t) => {
  let seenInit = null;
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    seenInit = init ?? {};
    return new Response('<svg xmlns="http://www.w3.org/2000/svg"><text>LIVE</text></svg>', {
      status: 200,
      headers: { "Content-Type": "image/svg+xml" }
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
  assert.equal(res.headers.get("x-frame-options"), "DENY");
  assert.equal(res.headers.get("access-control-allow-origin"), null);
  assert.equal(seenInit.redirect, "error");
  assert.equal(seenInit.headers["X-Badge-Secret"], "unit-test-secret");
});

test("worker.js falls back cleanly on HTML with inline <svg>, unsafe <script> SVG, or non-HTTPS URL", async (t) => {
  const payloads = [
    new Response("<!doctype html><html><body><svg><path/></svg>Sign in</body></html>", {
      status: 200,
      headers: { "Content-Type": "text/html; charset=utf-8" }
    }),
    new Response("<html><body><svg viewBox='0 0 10 10'></svg></body></html>", {
      status: 200
    }),
    new Response('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>', {
      status: 200,
      headers: { "Content-Type": "image/svg+xml" }
    })
  ];

  let callIdx = 0;
  t.mock.method(globalThis, "fetch", async () => payloads[callIdx++]);

  const env = {
    KUMA_BADGE_URL: "https://kuma.example.invalid/api/badge/1/status",
    ASSETS: { async fetch() { throw new Error("should not hit ASSETS"); } }
  };

  for (let i = 0; i < payloads.length; i++) {
    const res = await worker.fetch(new Request("https://cv.nico-core.de/status-badge.svg"), env);
    assert.equal(res.status, 200);
    assert.match(await res.text(), /aria-label="STATUS: UP"/);
    assert.equal(res.headers.get("cache-control"), "public, max-age=30, s-maxage=30");
  }

  let insecureFetched = false;
  t.mock.method(globalThis, "fetch", async () => {
    insecureFetched = true;
    return new Response("<svg></svg>", { status: 200 });
  });

  const httpRes = await worker.fetch(new Request("https://cv.nico-core.de/api/status-badge"), {
    KUMA_BADGE_URL: "http://kuma.example.invalid/api/badge/1/status",
    KUMA_BADGE_SECRET: "never-send-over-http",
    ASSETS: { async fetch() { throw new Error("should not hit ASSETS"); } }
  });
  assert.equal(insecureFetched, false, "worker must never send secret over plaintext http://");
  assert.match(await httpRes.text(), /aria-label="STATUS: UP"/);
});

test("worker.js caches normalized badge responses in caches.default and serves HEAD empty-body", async (t) => {
  const store = new Map();
  const prevCaches = globalThis.caches;
  globalThis.caches = {
    default: {
      async match(req) {
        const hit = store.get(req.url);
        return hit ? hit.clone() : undefined;
      },
      async put(req, res) {
        store.set(req.url, res.clone());
      }
    }
  };
  t.after(() => {
    globalThis.caches = prevCaches;
  });

  let upstreamHits = 0;
  t.mock.method(globalThis, "fetch", async () => {
    upstreamHits += 1;
    throw new Error("simulated tunnel timeout");
  });

  const env = {
    KUMA_BADGE_URL: "https://kuma.example.invalid/api/badge/1/status",
    ASSETS: { async fetch() { throw new Error("should not hit ASSETS"); } }
  };

  const first = await worker.fetch(
    new Request("https://cv.nico-core.de/api/status-badge?bust=1"),
    env
  );
  assert.equal(first.status, 200);
  assert.match(await first.text(), /aria-label="STATUS: UP"/);
  assert.equal(upstreamHits, 1);

  const second = await worker.fetch(
    new Request("https://cv.nico-core.de/status-badge.svg?bust=2"),
    env
  );
  assert.equal(second.status, 200);
  assert.match(await second.text(), /aria-label="STATUS: UP"/);
  assert.equal(upstreamHits, 1, "normalized edge cache should absorb repeated requests during outage");

  const headRes = await worker.fetch(
    new Request("https://cv.nico-core.de/api/status-badge", { method: "HEAD" }),
    env
  );
  assert.equal(headRes.status, 200);
  assert.equal(await headRes.text(), "");
  assert.equal(upstreamHits, 1);
});
