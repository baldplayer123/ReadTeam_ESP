// Bootstrap : thème, routes, raccourcis, flux temps réel.
import { state, emit, on, setSummary, setStream, setDevice, device } from "./js/store.js";
import { openStream, getSummary, sendCommand, exportUrl } from "./js/api.js";
import { $, debounce, clock, num, setBusy } from "./js/ui/dom.js";
import { toast } from "./js/ui/toast.js";
import { closeDrawer, drawerOpen } from "./js/ui/drawer.js";
import { initPalette, openPalette, paletteOpen, closePalette } from "./js/ui/palette.js";
import { showNetwork } from "./js/networkDetail.js";
import { jobConsoleState, reopenJobConsole, stopCurrentJob } from "./js/ui/jobConsole.js";
import * as viewMap from "./js/views/map.js";
import * as viewNetworks from "./js/views/networks.js";
import * as viewSessions from "./js/views/sessions.js";
import * as viewDevice from "./js/views/device.js";
import * as viewStats from "./js/views/stats.js";
import * as viewCommands from "./js/views/commands.js";

const VIEWS = { map: viewMap, networks: viewNetworks, sessions: viewSessions, device: viewDevice, stats: viewStats, commands: viewCommands };
const TITLES = { map: "Carte", networks: "Réseaux", sessions: "Sessions", device: "Module", stats: "Statistiques", commands: "Commandes" };

let current = null;      // instance de vue montée
let currentRoute = null;
const content = $("#content");

/* ---------- Thème ---------- */
function applyTheme(t) {
  document.documentElement.dataset.theme = t;
  localStorage.setItem("c2.theme", t);
  const btn = $("#theme-btn");
  if (btn) {
    // Bouton à deux états : « pressé » = thème sombre actif.
    btn.setAttribute("aria-pressed", String(t === "dark"));
    btn.title = t === "dark" ? "Passer au thème clair" : "Passer au thème sombre";
  }
  emit("theme", t);
}
function toggleTheme() {
  applyTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
}
applyTheme(localStorage.getItem("c2.theme") || "dark");
$("#theme-btn").addEventListener("click", toggleTheme);

/* ---------- Sidebar (menu mobile) ---------- */
function setSidebar(open) {
  $("#sidebar").classList.toggle("open", open);
  $("#sidebar-backdrop").classList.toggle("open", open);
  $("#nav-toggle").setAttribute("aria-expanded", String(open));
}
$("#nav-toggle").addEventListener("click", () => setSidebar(!$("#sidebar").classList.contains("open")));
$("#sidebar-backdrop").addEventListener("click", () => setSidebar(false));
window.matchMedia("(min-width: 901px)").addEventListener("change", (e) => { if (e.matches) setSidebar(false); });

/* ---------- Routes ---------- */
function navigate(route, opts = {}) {
  setSidebar(false);
  if (!VIEWS[route]) route = "map";
  if (currentRoute === route) {
    if (opts.q !== undefined) current?.focusSearch?.();
    return;
  }
  current?.destroy?.();
  content.innerHTML = "";
  currentRoute = route;
  document.querySelectorAll(".nav-item").forEach((b) => {
    const on = b.dataset.route === route;
    b.classList.toggle("active", on);
    if (on) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  });
  $("#page-title").textContent = TITLES[route];
  if (location.hash !== `#/${route}`) history.replaceState(null, "", `#/${route}`);
  current = VIEWS[route].mount(content, ctx);
  if (opts.q !== undefined) {
    requestAnimationFrame(() => {
      const input = content.querySelector("#nw-q");
      if (input) { input.value = opts.q; input.dispatchEvent(new Event("input")); }
    });
  }
}

document.querySelectorAll(".nav-item").forEach((b) =>
  b.addEventListener("click", () => navigate(b.dataset.route)));

window.addEventListener("hashchange", () => {
  const r = location.hash.replace(/^#\//, "") || "map";
  if (r !== currentRoute) navigate(r);
});

/* ---------- Contexte partagé ---------- */
const ctx = {
  state,
  navigate,
  toggleTheme,
  openNetwork: (n) => showNetwork(n.mac, n.type, ctx),
  focusOnMap(lat, lon, mac) {
    closeDrawer();
    if (currentRoute !== "map") navigate("map");
    requestAnimationFrame(() => current?.focus?.(lat, lon, mac));
  },
  async scanNow() {
    if (!state.deviceId) return toast({ title: "Aucun module sélectionné", kind: "warn" });
    const btn = $("#scan-btn");
    if (btn.classList.contains("is-busy")) return;
    const restore = setBusy(btn, "Envoi…");
    try {
      await sendCommand(state.deviceId, "scan");
      toast({ title: "Scan envoyé", sub: state.deviceId, kind: "ok", ttl: 2500 });
    } catch (e) {
      toast({ title: "Scan impossible", sub: e.message, kind: "bad" });
    } finally {
      restore();
    }
  },
  exportCsv() { location.href = exportUrl({ device: state.deviceId }); },
  refresh() { fetchSummary(); current?.refresh?.(); },
  selectDevice: setDevice,
};

/* ---------- Chrome live : module sélectionné + compteurs ---------- */
const compact = (n) => {
  const v = Number(n || 0);
  if (!v) return "";
  return v >= 10000
    ? new Intl.NumberFormat("fr-FR", { notation: "compact", maximumFractionDigits: 1 }).format(v)
    : num(v);
};
const rssiKind = (r) => (r == null ? "" : r >= -70 ? "rssi-g" : r >= -85 ? "rssi-m" : "rssi-b");

// Libellés courts des travaux radio (bandeau « travail actif » et pilule de la topbar).
const JOB_SHORT = {
  evil: "Evil Twin", deauth: "Deauth", pmkid: "PMKID", handshake: "Handshake", sta: "Connexion STA",
};

function renderChrome() {
  const d = device();
  const st = d?.state || {};
  const online = d?.status === "online";
  const rssi = st.rssi;

  $("#live-dot").className = "dot " + (d && online ? "ok" : d ? "bad" : "");
  const rssiEl = $("#live-rssi");
  rssiEl.textContent = rssi == null ? "— dBm" : `${rssi} dBm`;
  rssiEl.className = "rssi " + rssiKind(rssi);
  $("#live-module").title = d
    ? `${d.id} · ${online ? "en ligne" : "hors ligne"}${rssi != null ? ` · RSSI ${rssi} dBm` : ""}`
    : "Aucun module sélectionné";

  $("#live-work").hidden = !st.radio;
  if (st.radio) $("#live-work-txt").textContent = JOB_SHORT[st.radio] || String(st.radio).replace(/_/g, " ");
  const btn = $("#scan-btn");
  if (!btn.classList.contains("is-busy")) btn.disabled = !state.deviceId;

  const c = state.summary?.counts;
  $("#nav-count-networks").textContent = compact((c?.wifi || 0) + (c?.ble || 0));
  $("#nav-count-sessions").textContent = compact(c?.sessions);
}

$("#live-module").addEventListener("click", () => navigate("device"));
$("#live-work").addEventListener("click", () => navigate("commands"));
$("#scan-btn").addEventListener("click", () => ctx.scanNow());
on("summary", renderChrome);
on("device", renderChrome);

/* ---------- Pilule de travail radio (topbar) ---------- */
const jobPill = document.createElement("div");
jobPill.className = "job-pill";
jobPill.id = "job-pill";
jobPill.hidden = true;
jobPill.innerHTML = `
  <button type="button" class="jp-open" id="job-pill-open" title="Ouvrir la console de travail">
    <span class="dot" id="job-pill-dot"></span>
    <span class="jp-k" id="job-pill-k">En cours</span>
    <span class="jp-t" id="job-pill-txt">Travail</span>
    <span class="jp-time" id="job-pill-time">00:00</span>
  </button>
  <button type="button" class="jp-stop" id="job-pill-stop" title="Arrêter le travail radio">Arrêter</button>`;
$(".topbar").insertBefore(jobPill, $("#live"));

const jobChrono = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
};

let jobPillTimer = null;
function renderJobPill() {
  const st = jobConsoleState();
  if (!st.exists) {
    jobPill.hidden = true;
    if (jobPillTimer) { clearInterval(jobPillTimer); jobPillTimer = null; }
    return;
  }
  const running = !st.ended;
  const kind = running ? "run" : st.state === "ok" ? "ok" : "bad";
  jobPill.hidden = false;
  jobPill.className = `job-pill ${kind}`;
  $("#job-pill-dot").className = `dot ${running ? "warn" : kind === "ok" ? "ok" : "bad"}`;
  $("#job-pill-k").textContent = running ? "En cours" : kind === "ok" ? "Terminé" : "Échec";
  $("#job-pill-txt").textContent = JOB_SHORT[st.job] || st.title;
  $("#job-pill-time").textContent = jobChrono((st.endedAt || Date.now()) - st.started);
  $("#job-pill-stop").hidden = !running;
  jobPill.title = st.result ? `${st.title} — ${st.result.text}` : st.title;
  if (running && !jobPillTimer) jobPillTimer = setInterval(renderJobPill, 1000);
  if (!running && jobPillTimer) { clearInterval(jobPillTimer); jobPillTimer = null; }
}
$("#job-pill-open").addEventListener("click", () => reopenJobConsole());
$("#job-pill-stop").addEventListener("click", () => stopCurrentJob());
on("jobconsole", renderJobPill);

/* ---------- Résumé (polling de repli + temps réel) ---------- */
let polling = null;
const fetchSummary = debounce(async () => {
  try {
    const s = await getSummary();
    setSummary(s);
    $("#broker-dot").className = "dot " + (s.broker ? "ok" : "bad");
    $("#broker-txt").textContent = s.broker ? "broker connecté" : "broker injoignable";
    $("#updated").textContent = "maj " + clock();
    syncDeviceSelect(s.devices || []);
  } catch {
    $("#broker-dot").className = "dot bad";
    $("#broker-txt").textContent = "serveur injoignable";
  }
}, 250);

function syncDeviceSelect(devices) {
  const sel = $("#device-select");
  const ids = devices.map((d) => d.id);
  const sig = ids.join("|");
  if (sel.dataset.sig !== sig) {
    sel.dataset.sig = sig;
    sel.innerHTML = ids.length
      ? ids.map((id) => `<option value="${id}">${id}</option>`).join("")
      : `<option value="">aucun module</option>`;
  }
  if (state.deviceId) sel.value = state.deviceId;
  sel.disabled = !ids.length;
}
$("#device-select").addEventListener("change", (e) => setDevice(e.target.value));

function startPolling() {
  if (polling) return;
  polling = setInterval(() => { if (!document.hidden) fetchSummary(); }, 5000);
}
function stopPolling() {
  if (polling) { clearInterval(polling); polling = null; }
}

/* ---------- Flux SSE ---------- */
openStream((ev) => {
  switch (ev.type) {
    case "hello":
      fetchSummary();
      break;
    case "status":
      fetchSummary();
      break;
    case "ack":
      emit("ack", ev);
      fetchSummary();
      break;
    case "session":
      emit("session", ev);
      fetchSummary();
      break;
    case "net":
      emit("net", ev);
      fetchSummary();
      break;
    case "cmd":
      break;
    default:
      break;
  }
}, (st) => {
  setStream(st);
  if (st === "open") { stopPolling(); }
  else { startPolling(); }
});

/* ---------- Clavier ---------- */
document.addEventListener("keydown", (e) => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || "");
  if (e.key === "Escape") {
    if (paletteOpen()) return closePalette();
    if (drawerOpen()) return closeDrawer();
    if ($("#sidebar").classList.contains("open")) return setSidebar(false);
  }
  if (typing) return;
  // Les raccourcis de vue restent inactifs tant qu'une surcouche est ouverte.
  if (drawerOpen() || paletteOpen()) return;
  if (e.key >= "1" && e.key <= "6") {
    const r = ["map", "networks", "sessions", "device", "stats", "commands"][Number(e.key) - 1];
    if (r) { e.preventDefault(); navigate(r); }
  }
  if (e.key === "/") {
    e.preventDefault();
    if (currentRoute === "networks") current?.focusSearch?.();
    else navigate("networks", { q: "" });
  }
  if (e.key.toLowerCase() === "s" && !e.ctrlKey && !e.metaKey && !e.altKey) {
    e.preventDefault();
    ctx.scanNow();
  }
});

document.addEventListener("visibilitychange", () => { if (!document.hidden) fetchSummary(); });

/* ---------- Palette ---------- */
initPalette({
  navigate,
  toggleTheme,
  scanNow: ctx.scanNow,
  exportCsv: ctx.exportCsv,
  refresh: ctx.refresh,
  openNetwork: (n) => showNetwork(n.mac, n.type, ctx),
});

$("#search-btn").addEventListener("click", () => openPalette());

/* ---------- Démarrage ---------- */
fetch("/static/company_ids.json")
  .then((r) => r.json())
  .then((list) => list.forEach((c) => state.companies.set(c.code, c.name)))
  .catch(() => {});

navigate(location.hash.replace(/^#\//, "") || "map");
renderChrome();
fetchSummary();
