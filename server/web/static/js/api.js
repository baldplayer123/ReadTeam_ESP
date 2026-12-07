// Client HTTP + flux temps réel (SSE).
export async function api(path, opts) {
  const r = await fetch(path, opts);
  if (!r.ok) {
    let detail = "";
    try { detail = (await r.json()).detail || ""; } catch { detail = await r.text(); }
    throw new Error(`${r.status}${detail ? " — " + detail : ""}`);
  }
  return r.json();
}

export const getSummary = () => api("/api/summary");
export const getSessions = (q = {}) => api("/api/sessions?" + new URLSearchParams(q));
export const getNetworks = (q = {}) => api("/api/networks?" + new URLSearchParams(q));
export const getNetwork = (mac, type) => api(`/api/networks/${encodeURIComponent(mac)}?type=${type}`);
export const getHistory = (mac, type, limit = 300) =>
  api(`/api/networks/${encodeURIComponent(mac)}/history?type=${type}&limit=${limit}`);
export const getStats = () => api("/api/stats");
export const getAcks = (after = 0) => api(`/api/acks?after=${after}`);
export const sendCommand = (device, cmd, extra = {}) =>
  api("/api/cmd", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ device, cmd, ...extra }),
  });

export const clearData = (scope, confirm) =>
  api("/api/data/clear", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ scope, confirm }),
  });

export function exportUrl({ device, type, since } = {}) {
  const q = new URLSearchParams();
  if (device) q.set("device", device);
  if (type) q.set("type", type);
  if (since) q.set("since", since);
  const s = q.toString();
  return "/api/export.csv" + (s ? "?" + s : "");
}

/**
 * Ouvre le flux SSE. `onEvent(event)` reçoit {type, ...}.
 * EventSource gère la reconnexion ; on signale l'état via onStatus("open"|"error").
 */
export function openStream(onEvent, onStatus) {
  let es;
  let retry = 0;
  const connect = () => {
    es = new EventSource("/api/stream");
    es.onopen = () => { retry = 0; onStatus?.("open"); };
    es.onerror = () => { onStatus?.("error"); };   // EventSource retente seul
    es.onmessage = (m) => {
      if (!m.data) return;
      try { onEvent(JSON.parse(m.data)); } catch { /* ignore */ }
    };
  };
  connect();
  return {
    close() { es?.close(); },
  };
}
