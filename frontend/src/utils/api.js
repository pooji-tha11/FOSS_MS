export function getCookie(name) {
  const match = document.cookie
    .split("; ")
    .find((row) => row.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.split("=")[1]) : "";
}

export async function apiFetch(url, options = {}) {
  const method = (options.method || "GET").toUpperCase();
  const headers = { ...(options.headers || {}) };
  if (options.body && !(options.body instanceof FormData) && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }
  if (!["GET", "HEAD", "OPTIONS"].includes(method)) {
    headers["X-CSRF-Token"] = getCookie("foss_csrf");
  }

  const res = await fetch(url, {
    ...options,
    method,
    credentials: "include",
    headers,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail =
      typeof data.detail === "string"
        ? data.detail
        : Array.isArray(data.detail)
          ? data.detail.map((d) => d.msg).join(", ")
          : "Request failed.";

    // Only signed-in pages use apiFetch, so any 401 means the session has ended
    if (res.status === 401) {
      window.dispatchEvent(new CustomEvent("foss:session-expired"));
    } else if (res.status === 503) {
      window.dispatchEvent(new CustomEvent("foss:maintenance"));
    }

    const err = new Error(detail);
    err.status = res.status;
    throw err;
  }
  return data;
}
