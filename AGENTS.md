# CV & Portfolio Guidelines (`cv-website`)

## 1. Project Overview & Architecture
- **Purpose:** Interactive CV and IT infrastructure portfolio for Nico Bührig, hosted at `https://cv.nico-core.de`.
- **Frontend Stack:** Semantic HTML5, Vanilla CSS3 (Custom Design System in `styles.css`, including responsive and `@media print` rules), modern Vanilla JavaScript (`script.js`).
- **Edge Backend & Static Assets:** Cloudflare Worker in `worker.js` with `wrangler.jsonc`, `_headers`, and `.assetsignore` (serves static assets from root with strict ignore allowlist checks and handles `/api/status-badge` proxying with Edge Cache, strict SVG validation, and resilient SVG fallback).
- **Deployment:** GitOps via Cloudflare Workers (Static Assets). Pushes to `main` automatically deploy to production.

## 2. Development & Styling Principles
- **No Heavy Frameworks:** Pure Vanilla web technologies — do not introduce heavy UI frameworks (React, Vue) or bundlers unless explicitly requested.
- **Responsive, Printable & Accessible:** Ensure WCAG AA+ contrast, responsive mobile/desktop layouts, clean print/PDF output, semantic HTML5 landmarks, and clean ARIA attributes.
- **Local Testing & Verification:**
  - Static preview: `python -m http.server 8000`
  - Checks & unit tests: `node --check script.js && node --check worker.js && node --test .github/tests/site.test.mjs`
  - Workflow lint: `actionlint`
- **Worker & Asset Safety:** Maintain Cloudflare Workers compatibility in `worker.js` and `wrangler.jsonc`. Because `assets.directory` is `"."`, every non-public root file must be listed in `.assetsignore` and covered by `.github/tests/site.test.mjs`.
