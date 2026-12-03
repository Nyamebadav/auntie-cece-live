/** Keep API keys out of the worker address the page stores. */

export function sanitizeWorkerUrl(raw) {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return "";
  let url;
  try {
    url = new URL(trimmed);
  } catch {
    throw new Error("Enter a full https address for the worker.");
  }
  if (url.username || url.password) {
    throw new Error("Remove any username or password from the worker address.");
  }
  if (url.protocol !== "https:") {
    throw new Error("The worker address must use https.");
  }
  if (url.search || url.hash) {
    throw new Error("Remove extra parameters from the worker address. API keys do not belong in it.");
  }
  const path = url.pathname.replace(/\/+$/, "");
  return url.origin + path;
}

export function sessionEndpoint(raw) {
  const clean = sanitizeWorkerUrl(raw);
  if (!clean) return "";
  const url = new URL(clean);
  if (!url.pathname || url.pathname === "/") url.pathname = "/session";
  return url.toString();
}
