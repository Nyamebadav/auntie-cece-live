/**
 * Mints short-lived Gemini and Simli tokens.
 * API keys stay in Worker secrets. Nothing here is deployed automatically.
 *
 * Browser calls are limited to https://nyamebadav.github.io
 */

const ALLOWED_ORIGIN = "https://nyamebadav.github.io";
const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 8;
const hits = new Map();

function scrub(text, secrets) {
  let out = String(text || "");
  for (const secret of secrets) {
    if (secret && String(secret).length > 4) out = out.split(String(secret)).join("[redacted]");
  }
  return out.slice(0, 300);
}

function json(body, status, extra) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...extra
    }
  });
}

function corsHeaders() {
  return {
    "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin"
  };
}

function allowed(request) {
  return request.headers.get("Origin") === ALLOWED_ORIGIN;
}

function limited(request) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const now = Date.now();
  if (hits.size > 500) hits.clear();
  const recent = (hits.get(ip) || []).filter((time) => now - time < WINDOW_MS);
  if (recent.length >= MAX_PER_WINDOW) {
    hits.set(ip, recent);
    return true;
  }
  recent.push(now);
  hits.set(ip, recent);
  return false;
}

async function mintGemini(env, secrets) {
  const response = await fetch("https://generativelanguage.googleapis.com/v1beta/auth_tokens", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": env.GEMINI_API_KEY
    },
    body: JSON.stringify({
      uses: 1,
      expireTime: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
      newSessionExpireTime: new Date(Date.now() + 60 * 1000).toISOString()
    })
  });
  const raw = await response.text();
  if (!response.ok) {
    throw new Error(`Gemini token request failed (${response.status}): ${scrub(raw, secrets)}`);
  }
  const data = JSON.parse(raw);
  const token = data.name || data.token;
  if (!token) throw new Error("Gemini did not return a token name.");
  return token;
}

async function mintSimli(env, secrets) {
  const headers = { "x-simli-api-key": env.SIMLI_API_KEY };
  const faceId = String(env.SIMLI_FACE_ID || "").trim();
  if (!faceId) throw new Error("SIMLI_FACE_ID is empty.");
  const [tokenRes, iceRes] = await Promise.all([
    fetch("https://api.simli.ai/compose/token", {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({
        faceId,
        handleSilence: true,
        maxSessionLength: Number(env.SIMLI_MAX_SESSION_SECONDS || 600),
        maxIdleTime: Number(env.SIMLI_MAX_IDLE_SECONDS || 90)
      })
    }),
    fetch("https://api.simli.ai/compose/ice", { headers })
  ]);
  const tokenRaw = await tokenRes.text();
  if (!tokenRes.ok) {
    throw new Error(`Simli token request failed (${tokenRes.status}): ${scrub(tokenRaw, secrets)}`);
  }
  const tokenData = JSON.parse(tokenRaw);
  if (!tokenData.session_token) throw new Error("Simli did not return a session token.");
  let iceServers = [{ urls: ["stun:stun.l.google.com:19302"] }];
  if (iceRes.ok) {
    const iceData = await iceRes.json();
    if (Array.isArray(iceData)) iceServers = iceData;
    else if (Array.isArray(iceData?.iceServers)) iceServers = iceData.iceServers;
  }
  return { sessionToken: tokenData.session_token, iceServers };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    if (request.method === "GET" && path === "/") {
      return new Response(
        [
          "Auntie CeCe token service.",
          "POST /session from https://nyamebadav.github.io only.",
          `Gemini secret set: ${env.GEMINI_API_KEY ? "yes" : "no"}`,
          `Simli secret set: ${env.SIMLI_API_KEY ? "yes" : "no"}`,
          `Simli face id set: ${env.SIMLI_FACE_ID ? "yes" : "no"}`,
          ""
        ].join("\n"),
        { headers: { "Content-Type": "text/plain; charset=utf-8" } }
      );
    }

    if (!allowed(request)) {
      return json({ error: "This worker only accepts the Auntie CeCe site." }, 403);
    }
    const headers = corsHeaders();
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (request.method !== "POST" || path !== "/session") {
      return json({ error: "POST /session is the only call this worker accepts." }, 405, headers);
    }
    if (limited(request)) {
      return json({ error: "Too many session starts. Wait a minute and try again." }, 429, {
        ...headers,
        "Retry-After": "60"
      });
    }

    const secrets = [env.GEMINI_API_KEY, env.SIMLI_API_KEY];
    let raw = "";
    try {
      raw = await request.text();
    } catch {
      raw = "";
    }
    if (raw.length > 2000 || /aiza|api[_-]?key|secret/i.test(raw)) {
      return json({ error: "Do not send API keys to this worker." }, 400, headers);
    }
    if (!env.GEMINI_API_KEY || !env.SIMLI_API_KEY) {
      return json({ error: "The worker is missing a secret. Live mode stays off." }, 500, headers);
    }

    try {
      const [geminiToken, simli] = await Promise.all([
        mintGemini(env, secrets),
        mintSimli(env, secrets)
      ]);
      return json(
        {
          geminiToken,
          model: env.GEMINI_MODEL || "gemini-4-live",
          voice: env.GEMINI_VOICE || "Kore",
          simli
        },
        200,
        headers
      );
    } catch (error) {
      return json(
        { error: scrub(error?.message || "Live tokens could not be created.", secrets) },
        502,
        headers
      );
    }
  }
};
