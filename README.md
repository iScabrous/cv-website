# 🌐 Personal CV & Portfolio Website

[![Website](https://img.shields.io/badge/Live_Demo-cv.nico--core.de-007acc?style=flat-square&logo=cloudflare&logoColor=white)](https://cv.nico-core.de)
[![Cloudflare Workers](https://img.shields.io/badge/Deployed_with-Cloudflare_Workers-F38020?style=flat-square&logo=cloudflare&logoColor=white)](https://workers.cloudflare.com/)

Interaktiver Lebenslauf und IT-Infrastruktur-Portfolio von **Nico Bührig** mit Einblicken in praktische Erfahrungen mit Virtualisierung, Netzwerksicherheit und Homelab-Architektur.

---

### 🛠️ Architektur & Tech-Stack

- **Frontend:** Semantisches HTML5, Vanilla CSS3 (Custom Design System inkl. Mobile- & Print-/PDF-Stylesheet), modernes Vanilla JavaScript.
- **Hosting & Edge-CDN:** Cloudflare Workers mit Static Assets (`wrangler.jsonc`, `_headers`, `.assetsignore`).
- **Edge Worker Proxy:** Cloudflare Worker (`worker.js`) als gehärtetes API-Gateway für `/api/status-badge` mit Edge-Caching (`caches.default`, 60s Live / 30s Fallback), strikter SVG-Validierung, Redirect-Schutz und konfigurierbarer Upstream-URL über `KUMA_BADGE_URL` (optional abgesichert via `KUMA_BADGE_SECRET`-Header).
- **GitOps & CI:** Automatisierte Syntax-, Security-Header-, Asset-Paritäts- und Worker-Unit-Tests via GitHub Actions sowie Deployment bei Push auf `main`.

---

### 🚀 Lokale Entwicklung & Tests

Die Seite benötigt keine Build-Tools und kann direkt im Browser geöffnet oder über einen lokalen Webserver gestartet werden:

```bash
# Statischer Webserver (Python 3)
python -m http.server 8000

# Syntax- & Unit-Tests (Node.js >= 20, ohne externe Dependencies)
node --check script.js
node --check worker.js
node --test .github/tests/site.test.mjs
```
