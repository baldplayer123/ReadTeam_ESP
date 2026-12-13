// Utilitaires DOM et formatage.
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function esc(v) {
  return String(v ?? "").replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}

/** Crée un élément à partir d'une chaîne HTML (unique racine). */
export function el(html) {
  const t = document.createElement("template");
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

export function setHTML(node, html) { node.innerHTML = html; }

export const ago = (ts) => {
  if (!ts) return "jamais";
  const s = Math.max(0, Math.round(Date.now() / 1000 - ts));
  if (s < 5) return "à l'instant";
  if (s < 60) return `il y a ${s} s`;
  if (s < 3600) return `il y a ${Math.floor(s / 60)} min`;
  if (s < 86400) return `il y a ${Math.floor(s / 3600)} h`;
  return `il y a ${Math.floor(s / 86400)} j`;
};

export const utc = (t) => t ? new Date(t * 1000).toISOString().replace("T", " ").slice(0, 19) : "—";
export const clock = (t) => new Date((t || Date.now() / 1000) * 1000).toLocaleTimeString();
export const num = (n) => (n == null ? "—" : Number(n).toLocaleString("fr-FR"));
export const kb = (b) => b == null ? "—" : `${Math.round(b / 1024)} Ko`;
export const dur = (ms) => ms == null ? "—" : `${(ms / 1000).toFixed(1)} s`;
export const pct = (v) => `${Math.round(v * 100)} %`;

export const rssiClass = (r) => (r >= -60 ? "rssi-g" : r >= -75 ? "rssi-m" : "rssi-b");
export const rssiBars = (r) => (r >= -60 ? 4 : r >= -70 ? 3 : r >= -80 ? 2 : 1);

export function band(n) {
  if (n.freq) return n.freq >= 5000 ? "5 GHz" : "2,4 GHz";
  if (n.channel) return n.channel > 14 ? "5 GHz" : "2,4 GHz";
  return "—";
}

export function secClass(auth) {
  const a = (auth || "").toUpperCase();
  if (a.includes("WPA3")) return "ok";
  if (a.includes("WPA2") || a.includes("WPA") || a.includes("EAP")) return "acc";
  if (a.includes("WEP")) return "bad";
  // [ESS] est présent sur toutes les chaînes WiGLE : réseau ouvert uniquement
  // si aucun chiffrement n'est mentionné (ex. "[ESS]" seul) ou explicitement OPEN/OWE.
  const open = a === "[ESS]" || a.includes("OPEN") || a.includes("OWE");
  if (open && !/WPA|WEP|EAP/.test(a)) return "warn";
  return "";
}

export const mfgrName = (id, companies) =>
  id == null ? "—" : companies.get(id) || `0x${Number(id).toString(16).padStart(4, "0")}`;

/** Délégation d'événements simple. */
export function delegate(root, selector, event, handler) {
  root.addEventListener(event, (e) => {
    const target = e.target.closest(selector);
    if (target && root.contains(target)) handler(e, target);
  });
}

/** Debounce. */
export function debounce(fn, ms = 250) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

export function emptyState(text, sub = "") {
  return `<div class="empty">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round">
      <circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
    <div>${esc(text)}</div>${sub ? `<div class="muted" style="font-size:12px">${esc(sub)}</div>` : ""}
  </div>`;
}

export function skeletonRow(cols = 6, rows = 6) {
  return Array.from({ length: rows }, () =>
    `<tr>${Array.from({ length: cols }, () => `<td><div class="skeleton" style="height:12px"></div></td>`).join("")}</tr>`
  ).join("");
}
