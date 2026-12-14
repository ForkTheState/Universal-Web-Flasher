/**
 * Locked-down CORS proxy for streaming GitHub Release .bin firmware assets
 * to the ForkTheState Universal Web Flasher on GitHub Pages.
 */

const PATH_RE = /^\/([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)\/releases\/download\/([^/]+)\/([^/]+\.bin)$/;

function resolveAllowedOrigin(request, env) {
  const configured = (env?.ALLOWED_ORIGIN || "*").trim();
  if (!configured || configured === "*") {
    return "*";
  }
  const reqOrigin = request.headers.get("Origin") || "";
  const allowedList = configured
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  if (allowedList.includes(reqOrigin)) {
    return reqOrigin;
  }
  return allowedList[0] || "*";
}

function corsHeaders(request, env) {
  return {
    "Access-Control-Allow-Origin": resolveAllowedOrigin(request, env),
    "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Range",
    "Access-Control-Expose-Headers": "Content-Length, ETag",
    "Vary": "Origin",
  };
}

function jsonResponse(data, status, request, env) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...corsHeaders(request, env),
    },
  });
}

function parseAllowedOwners(env) {
  return (env?.ALLOWED_OWNERS || "ForkTheState")
    .split(",")
    .map((o) => o.trim().toLowerCase())
    .filter(Boolean);
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          ...corsHeaders(request, env),
          "Access-Control-Max-Age": "86400",
        },
      });
    }

    if (request.method !== "GET" && request.method !== "HEAD") {
      return jsonResponse({ error: "Method not allowed" }, 405, request, env);
    }

    const url = new URL(request.url);
    const allowedOwners = parseAllowedOwners(env);

    if (url.pathname === "/health" || url.pathname === "/") {
      return jsonResponse(
        {
          ok: true,
          service: "forkthestate-web-flasher-proxy",
          allowed_owners: allowedOwners,
        },
        200,
        request,
        env
      );
    }

    const rawPath = url.pathname;
    if (
      rawPath.includes("..") ||
      rawPath.toLowerCase().includes("%2e%2e") ||
      rawPath.includes("\\")
    ) {
      return jsonResponse({ error: "Forbidden path" }, 403, request, env);
    }

    const match = PATH_RE.exec(rawPath);
    if (!match) {
      return jsonResponse(
        { error: "Forbidden: path must match /<owner>/<repo>/releases/download/<tag>/<file>.bin" },
        403,
        request,
        env
      );
    }

    const [, owner, repo, tag, file] = match;
    if (!allowedOwners.includes(owner.toLowerCase())) {
      return jsonResponse({ error: `Forbidden owner: ${owner}` }, 403, request, env);
    }

    const upstreamUrl = `https://github.com/${owner}/${repo}/releases/download/${tag}/${file}`;
    const upstream = await fetch(upstreamUrl, {
      method: request.method,
      redirect: "follow",
      headers: {
        "User-Agent": "ForkTheState-Universal-Web-Flasher",
      },
      cf: {
        cacheTtl: 86400,
        cacheEverything: true,
      },
    });

    if (!upstream.ok) {
      return jsonResponse(
        {
          error: `Upstream GitHub release fetch failed (${upstream.status})`,
          upstream_status: upstream.status,
        },
        upstream.status,
        request,
        env
      );
    }

    const responseHeaders = new Headers(corsHeaders(request, env));
    responseHeaders.set("Content-Type", "application/octet-stream");
    responseHeaders.set("Cache-Control", "public, max-age=3600");

    const contentLength = upstream.headers.get("Content-Length");
    if (contentLength) {
      responseHeaders.set("Content-Length", contentLength);
    }
    const etag = upstream.headers.get("ETag");
    if (etag) {
      responseHeaders.set("ETag", etag);
    }

    return new Response(request.method === "HEAD" ? null : upstream.body, {
      status: upstream.status,
      headers: responseHeaders,
    });
  },
};
