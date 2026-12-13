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

/* ------------------- feedback d'action (boutons) ------------------- */
const busyHtml = new WeakMap();

/** Passe un bouton en état « Envoi… » (désactivé) et renvoie la restauration. */
export function setBusy(btn, label = "Envoi…") {
  if (!btn) return () => {};
  if (!busyHtml.has(btn)) busyHtml.set(btn, btn.innerHTML);
  btn.classList.add("is-busy");
  btn.disabled = true;
  btn.setAttribute("aria-busy", "true");
  btn.textContent = label;
  return () => clearBusy(btn);
}

export function clearBusy(btn) {
  if (!btn) return;
  const html = busyHtml.get(btn);
  if (html == null) return;
  busyHtml.delete(btn);
  btn.classList.remove("is-busy");
  btn.removeAttribute("aria-busy");
  btn.disabled = false;
  btn.innerHTML = html;
}

const armedState = new WeakMap();

/** Double validation en place (sans popup) : premier clic = armé, second clic = exécution. */
export function armButton(btn, { label = "Confirmer", onConfirm, ms = 4000 } = {}) {
  if (!btn) return;
  if (armedState.has(btn)) {
    disarmButton(btn);
    onConfirm?.();
    return;
  }
  const html = btn.innerHTML;
  armedState.set(btn, { html, timer: setTimeout(() => disarmButton(btn), ms) });
  btn.classList.add("is-armed");
  btn.textContent = label;
}

export function disarmButton(btn) {
  const state = btn && armedState.get(btn);
  if (!state) return;
  armedState.delete(btn);
  clearTimeout(state.timer);
  btn.classList.remove("is-armed");
  btn.innerHTML = state.html;
}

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

/** Pluriel simple : pluriel(1, "réseau", "réseaux") → "réseau". */
export const plural = (n, one, many = `${one}s`) => (Number(n) === 1 ? one : many);

/** Compteur libellé : chiffre en gras + nom accordé (« 3 réseaux »). */
export const countLabel = (n, one, many) =>
  `<b>${num(n)}</b> ${esc(plural(n, one, many))}`;

/**
 * Tuile KPI homogène : libellé, valeur (nombre, unité ou texte) et précision.
 * `sub` est du HTML fourni par l'appelant (valeurs déjà formatées).
 */
export function kpiTile({ label, value, unit = "", text = false, sub = "", kind = "" }) {
  const shown = value == null ? "—" : String(value);
  return `<div class="kpi-tile${kind ? ` ${kind}` : ""}">
    <div class="label">${esc(label)}</div>
    <div class="value${text ? " text" : ""}">${esc(shown)}${unit ? `<span class="unit">${esc(unit)}</span>` : ""}</div>
    ${sub ? `<div class="sub">${sub}</div>` : ""}
  </div>`;
}

export const rssiClass = (r) => (r >= -60 ? "rssi-g" : r >= -75 ? "rssi-m" : "rssi-b");
export const rssiBars = (r) => (r >= -60 ? 4 : r >= -70 ? 3 : r >= -80 ? 2 : 1);

/** Micro-barres de signal (SVG 14×12, 4 paliers). Couleur héritée via currentColor. */
export function rssiMeter(r) {
  const n = r == null ? 0 : rssiBars(r);
  const bars = [4, 6, 8, 10].map((h, i) =>
    `<rect x="${i * 4}" y="${12 - h}" width="2" height="${h}" rx="1" class="${i < n ? "on" : ""}"/>`
  ).join("");
  const label = r == null ? "RSSI inconnu" : `RSSI ${r} dBm`;
  return `<svg class="rssi-meter ${rssiClass(r)}" viewBox="0 0 14 12" width="14" height="12" role="img" aria-label="${esc(label)}">${bars}</svg>`;
}

/** Famille de sécurité d'une chaîne d'authentification WiGLE. */
export function secKind(auth) {
  const a = (auth || "").toUpperCase();
  if (a.includes("WPA3")) return "wpa3";
  if (a.includes("WEP")) return "wep";
  if (a.includes("WPA2") || /\bWPA\b/.test(a) || a.includes("EAP")) return "wpa2";
  if ((a === "[ESS]" || a.includes("OPEN") || a.includes("OWE")) && !/WPA|WEP|EAP/.test(a)) return "open";
  return "other";
}

function legacyCopy(text) {
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.top = "-1000px";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand("copy"); } catch { ok = false; }
  ta.remove();
  return ok;
}

/** Copie dans le presse-papiers et reflète le résultat sur le bouton (classe .done + libellé). */
export async function copyToClipboard(text, btn = null) {
  let ok = false;
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); ok = true; }
    else ok = legacyCopy(text);
  } catch { ok = legacyCopy(text); }
  if (btn) {
    btn.classList.toggle("done", ok);
    btn.classList.toggle("failed", !ok);
    const label = btn.querySelector(".copy-label");
    const prev = label ? label.textContent : null;
    if (label) label.textContent = ok ? "Copié" : "Échec";
    clearTimeout(btn._copyTimer);
    btn._copyTimer = setTimeout(() => {
      btn.classList.remove("done", "failed");
      if (label) label.textContent = prev;
    }, 1300);
  }
  return ok;
}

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

/** Badge de statut générique : badge("en ligne", "ok"). */
export function badge(text, kind = "") {
  return `<span class="badge${kind ? ` ${kind}` : ""}">${esc(text)}</span>`;
}

/** Badge du type d'observation (Wi-Fi / BLE). */
export function typeBadge(type) {
  const ble = type === "BLE";
  return `<span class="badge tag-type ${ble ? "BLE" : "WIFI"}">${ble ? "BLE" : "Wi-Fi"}</span>`;
}

/** Badge de sécurité d'une chaîne d'authentification WiGLE. */
export function secBadge(auth) {
  return `<span class="badge ${secClass(auth)}">${esc(auth || "?")}</span>`;
}

/** Pastille d'état (`.dot`). */
export const dot = (kind = "") => `<span class="dot${kind ? ` ${kind}` : ""}"></span>`;

/** Cellule signal homogène : micro-barres + valeur + unité. */
export function rssiCell(rssi) {
  const kind = rssi == null ? "" : rssiClass(rssi);
  return `<span class="rssi-cell ${kind}">
    ${rssiMeter(rssi)}<span>${esc(rssi ?? "—")}</span><span class="unit">dBm</span>
  </span>`;
}

/**
 * Compatibilité d'une cible Wi-Fi avec les captures PMKID et Handshake WPA2-PSK.
 * `auth` est la chaîne AuthMode WiGLE de wifi_caps_str() ("[WPA2-PSK-CCMP][ESS]"…),
 * les formes courtes de wifi_auth_str() ("WPA2", "WPA2/WPA3", "OPEN"…) étant acceptées.
 * Garde-fou UX : la déclaration de l'AP ne prouve pas la négociation effective côté station.
 * Retourne { status, transition, reason } avec status ∈ "compatible" | "unknown" | "incompatible".
 */
export function wpa2CaptureSupport(auth) {
  const raw = String(auth ?? "").trim();
  const a = raw.toUpperCase();
  const token = a.replace(/[[\]]/g, "").trim();
  const unknown = () => ({
    status: "unknown", transition: false, reason: "AuthMode WiGLE indéterminé",
  });
  const incompatible = (reason) => ({ status: "incompatible", transition: false, reason });

  if (raw === "" || raw === "?" || /^(?:UNKNOWN|INCONNU|INCONNUE|\(INCONNU\))$/.test(token)) {
    return unknown();
  }

  const enterprise = /EAP|ENTERPRISE|802\.?1X/.test(a);
  // WPA2-PSK explicite, ou nom court « WPA2 » / « WPA2/WPA3 » (jamais WPA2-EAP).
  const psk2 = /WPA2[-\s]?PSK/.test(a)
    || (/WPA2/.test(a) && !/WPA2[-\s]?(?:EAP|ENT)/.test(a) && !enterprise);
  const wpa3 = /WPA3|\bSAE\b/.test(a);
  const transition = psk2 && wpa3 && !enterprise;

  if (psk2) {
    return transition
      ? {
        status: "compatible", transition: true,
        reason: "WPA2/WPA3 en mode transition : la station doit négocier WPA2-PSK",
      }
      : { status: "compatible", transition: false, reason: "WPA2-PSK" };
  }
  if (enterprise) return incompatible("Enterprise (EAP/802.1X)");
  if (wpa3) return incompatible("WPA3-SAE seul");
  if (/\bOWE\b/.test(a)) return incompatible("OWE");
  if (/\bWEP\b/.test(a)) return incompatible("WEP");
  if (/WPA[-\s]?PSK/.test(a)) return incompatible("WPA1 seul");
  if (/\bWAPI\b/.test(a)) return incompatible("WAPI-PSK");
  if (/\bDPP\b/.test(a)) return incompatible("DPP");

  // [ESS] accompagne toutes les chaînes WiGLE : ouvert seulement si rien d'autre.
  const bare = a.replace(/\[(?:ESS|WPS)\]/g, "").trim();
  if (bare === "" || /\bOPEN\b/.test(a)) return incompatible("réseau ouvert");
  return unknown();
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
