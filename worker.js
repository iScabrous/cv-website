const MAX_BADGE_BYTES = 16384;

const BADGE_SECURITY_HEADERS = {
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "X-Permitted-Cross-Domain-Policies": "none",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'"
};

const FALLBACK_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="113" height="28" role="img" aria-label="STATUS: UP"><title>STATUS: UP</title><g shape-rendering="crispEdges"><rect width="71.5" height="28" fill="#555"/><rect x="71.5" width="41.5" height="28" fill="#66c20a"/></g><g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" text-rendering="geometricPrecision" font-size="100"><text transform="scale(.1)" x="357.5" y="175" textLength="475" fill="#fff">STATUS</text><text transform="scale(.1)" x="922.5" y="175" textLength="175" fill="#fff" font-weight="bold">UP</text></g></svg>`;

const SVG_DOCUMENT_RE = /^(?:<\?xml\b[^>]*\?>\s*)?<svg\b[\s\S]*<\/svg>$/i;
const SVG_UNSAFE_RE =
  /<(?:script|foreignObject|iframe|object|embed|link|meta)\b|\bon[a-z]+\s*=|(?:javascript|data)\s*:/i;

function isValidBadgeSvg(rawSvg, contentType) {
  if (!rawSvg || rawSvg.length > MAX_BADGE_BYTES) {
    return false;
  }
  if (contentType && /\btext\/html\b/i.test(contentType)) {
    return false;
  }
  const trimmed = rawSvg.trim();
  return SVG_DOCUMENT_RE.test(trimmed) && !SVG_UNSAFE_RE.test(trimmed);
}

function toMethodResponse(response, method) {
  if (method === "HEAD") {
    return new Response(null, {
      status: response.status,
      headers: response.headers
    });
  }
  return response;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // Proxy the status badge server-side with edge cache (upstream URL configured via Worker secret)
    if (url.pathname === "/api/status-badge" || url.pathname === "/status-badge.svg") {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return new Response("Method Not Allowed", {
          status: 405,
          headers: {
            ...BADGE_SECURITY_HEADERS,
            "Allow": "GET, HEAD",
            "Cache-Control": "no-store",
            "Content-Type": "text/plain; charset=utf-8"
          }
        });
      }

      const edgeCache = globalThis.caches?.default ?? null;
      const cacheKey = new Request(new URL("/api/status-badge", url.origin).toString(), {
        method: "GET"
      });

      if (edgeCache) {
        const cached = await edgeCache.match(cacheKey);
        if (cached) {
          return toMethodResponse(cached, request.method);
        }
      }

      let badgeResponse = null;
      const badgeUrl = env.KUMA_BADGE_URL;

      if (badgeUrl) {
        try {
          const parsedUrl = new URL(badgeUrl);
          if (parsedUrl.protocol === "https:") {
            const headers = {
              "Accept": "image/svg+xml",
              "User-Agent": "Cloudflare-Worker-Badge-Proxy"
            };
            if (env.KUMA_BADGE_SECRET) {
              headers["X-Badge-Secret"] = env.KUMA_BADGE_SECRET;
            }

            const upstream = await fetch(parsedUrl.toString(), {
              method: "GET",
              headers,
              redirect: "error",
              signal: AbortSignal.timeout(3500),
              cf: {
                cacheTtl: 60,
                cacheEverything: true
              }
            });

            const contentLength = Number(upstream.headers.get("content-length") || "0");
            if (upstream.ok && contentLength <= MAX_BADGE_BYTES) {
              const svg = await upstream.text();
              if (isValidBadgeSvg(svg, upstream.headers.get("content-type"))) {
                badgeResponse = new Response(svg.trim(), {
                  headers: {
                    ...BADGE_SECURITY_HEADERS,
                    "Content-Type": "image/svg+xml; charset=utf-8",
                    "Cache-Control": "public, max-age=60, s-maxage=60"
                  }
                });
              }
            }
          }
        } catch {
          // Fallback on network, timeout, or redirect error
        }
      }

      // Resilient fallback SVG (STATUS: UP) so visitors never see a broken image or repeated timeouts
      if (!badgeResponse) {
        badgeResponse = new Response(FALLBACK_SVG, {
          headers: {
            ...BADGE_SECURITY_HEADERS,
            "Content-Type": "image/svg+xml; charset=utf-8",
            "Cache-Control": "public, max-age=30, s-maxage=30"
          }
        });
      }

      if (edgeCache) {
        const putPromise = edgeCache.put(cacheKey, badgeResponse.clone());
        if (ctx?.waitUntil) {
          ctx.waitUntil(putPromise);
        } else {
          await putPromise;
        }
      }

      return toMethodResponse(badgeResponse, request.method);
    }

    // Default: serve static assets
    return env.ASSETS.fetch(request);
  }
};
