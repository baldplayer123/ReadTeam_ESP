// Tableau de bord : interroge l'API toutes les 5 s (fetch) et met à jour la page sans la recharger.
"use strict";
const REFRESH_MS = 5000;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const companies = new Map();
let activeTab = "map", knownNets = new Set(), knownSessions = new Set(), lastAck = 0;
const pending = new Map();   // rid -> élément <li> en attente de réponse

async function api(path, opts) {
  const r = await fetch(path, opts);
  if (!r.ok) throw new Error(`${r.status} ${await r.text()}`);
  return r.json();
}

function ago(ts) {
  if (!ts) return "jamais";
  const s = Math.max(0, Math.round(Date.now() / 1000 - ts));
  if (s < 60) return `il y a ${s} s`;
  if (s < 3600) return `il y a ${Math.floor(s / 60)} min`;
  if (s < 86400) return `il y a ${Math.floor(s / 3600)} h`;
  return `il y a ${Math.floor(s / 86400)} j`;
}
const utc = (t) => t ? new Date(t * 1000).toISOString().replace("T", " ").slice(0, 19) : "–";
const rssiCls = (r) => r >= -60 ? "g" : r >= -75 ? "m" : "b";
const mfgr = (id) => id == null ? "" : companies.get(id) || "0x" + id.toString(16).padStart(4, "0");

function setCount(id, v) {
  const el = $(id);
  if (el.textContent !== String(v)) {
    el.textContent = v;
    el.classList.add("bump");
    setTimeout(() => el.classList.remove("bump"), 800);
  }
}

// ---- Résumé : broker, modules, compteurs ----
async function refreshSummary() {
  const s = await api("/api/summary");
  $("broker-dot").className = "dot " + (s.broker ? "ok" : "bad");
  $("broker-txt").textContent = s.broker ? "broker connecté" : "broker injoignable";
  setCount("n-wifi", s.counts.wifi); setCount("n-ble", s.counts.ble);
  setCount("n-sessions", s.counts.sessions); setCount("n-obs", s.counts.obs);

  $("devices").innerHTML = s.devices.map((d) => {
    const online = d.status === "online";
    const st = d.state || {};
    const extra = d.state ? `
      <dt>Firmware</dt><dd>${esc(st.fw)} · démarrage ${esc(st.boots)} (${esc(st.reset)})</dd>
      <dt>RAM</dt><dd>${Math.round((st.heap || 0) / 1024)} Ko libres, min ${Math.round((st.heap_min || 0) / 1024)} Ko</dd>
      <dt>Liaison</dt><dd>IP ${st.ip ? "✔" : "✘"} · MQTT ${st.mqtt ? "✔" : "✘"}${st.rssi != null ? ` · ${esc(st.rssi)} dBm` : ""}</dd>
      <dt>GNSS</dt><dd>${st.fix_age_s == null ? "?" : st.fix_age_s < 0 ? "jamais de position" : "dernière position " + ago(Date.now() / 1000 - st.fix_age_s)}</dd>
      <dt>Sessions</dt><dd>intervalle ${st.interval === 0 ? "continu" : esc(st.interval) + " s"} · file ${esc(st.queue)} · envoyées ${esc(st.sent)}${st.dropped ? ` · perdues ${esc(st.dropped)}` : ""}</dd>
      <dt>En marche</dt><dd>${Math.floor((st.up_s || 0) / 3600)} h ${Math.floor((st.up_s || 0) % 3600 / 60)} min</dd>
      <dt>État lu</dt><dd>${ago(d.state_at)}</dd>` : "";
    const ls = d.last_session;
    return `<div class="device"><h3><span class="dot ${online ? "ok" : "bad"}"></span>${esc(d.id)}
        <span class="dim">${esc(d.status || "?")}</span></h3><dl>
      <dt>Statut</dt><dd>${ago(d.status_at)}</dd>
      <dt>Dernier message</dt><dd>${ago(d.last_msg_at)}</dd>
      <dt>Dernière session</dt><dd>${ls ? `#${ls.id}, ${ago(ls.received_at)}` : "aucune"}</dd>${extra}</dl></div>`;
  }).join("") || `<p class="dim">Aucun module n'a encore publié.</p>`;

  const sel = $("c-device"), cur = sel.value;
  const ids = s.devices.map((d) => d.id);
  if (sel.options.length !== ids.length || [...sel.options].some((o, i) => o.value !== ids[i])) {
    sel.innerHTML = ids.map((id) => `<option>${esc(id)}</option>`).join("");
    if (ids.includes(cur)) sel.value = cur;
  }
}

// ---- Réseaux ----
async function refreshNets() {
  const p = new URLSearchParams({ sort: $("f-sort").value, limit: 500 });
  if ($("f-type").value) p.set("type", $("f-type").value);
  if ($("f-q").value.trim()) p.set("q", $("f-q").value.trim());
  const nets = await api("/api/networks?" + p);
  const first = knownNets.size === 0;
  $("nets-body").innerHTML = nets.map((n) => {
    const key = n.type + n.mac + n.seen;
    const isNew = !first && !knownNets.has(key);
    knownNets.add(key);
    const sec = n.type === "WIFI"
      ? `<span class="${n.auth === "[ESS]" ? "open" : ""}">${esc(n.auth)}</span>` : esc(mfgr(n.mfgr));
    return `<tr class="${isNew ? "new" : ""}"><td><span class="tag ${n.type}">${n.type === "WIFI" ? "Wi-Fi" : "BLE"}</span></td>
      <td>${esc(n.mac)}</td><td class="ssid">${n.ssid ? esc(n.ssid) : '<span class="dim">(caché)</span>'}</td>
      <td>${sec}</td><td>${n.channel || ""}</td><td class="rssi ${rssiCls(n.best_rssi)}">${n.best_rssi}</td>
      <td>${n.seen}</td><td>${esc(n.last_seen)}</td></tr>`;
  }).join("");
}

// ---- Sessions ----
async function refreshSessions() {
  const list = await api("/api/sessions?limit=100");
  const first = knownSessions.size === 0;
  $("sessions-body").innerHTML = list.map((s) => {
    const key = s.device + "#" + s.id;
    const isNew = !first && !knownSessions.has(key);
    knownSessions.add(key);
    const fixes = (s.fix || []).filter((f) => f.valid).length;
    return `<tr class="${isNew ? "new" : ""}"><td>${esc(s.device)}</td><td>${s.id}</td><td>${utc(s.t)}</td>
      <td>${(s.dur_ms / 1000).toFixed(1)} s</td><td>${fixes}/3</td>
      <td>${s.wifi}${s.wifi_ign ? ` <span class="dim">(+${s.wifi_ign})</span>` : ""}</td>
      <td>${s.ble}${s.ble_ign ? ` <span class="dim">(+${s.ble_ign})</span>` : ""}</td>
      <td>${s.rows}</td><td>${s.nofix}</td><td>${s.parts}</td></tr>`;
  }).join("") || `<tr><td colspan="10" class="dim">Aucune session reçue.</td></tr>`;
}

// ---- Carte (Leaflet) ----
let map, layers, fitted = false;
function initMap() {
  if (map || typeof L === "undefined") return;
  map = L.map("map").setView([46.6, 2.4], 6);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
    { maxZoom: 19, attribution: "&copy; OpenStreetMap" }).addTo(map);
  layers = { WIFI: L.layerGroup().addTo(map), BLE: L.layerGroup().addTo(map) };
}
async function refreshMap() {
  initMap();
  if (!map) return;
  const nets = await api("/api/networks?limit=5000");
  layers.WIFI.clearLayers(); layers.BLE.clearLayers();
  const pts = [];
  for (const n of nets) {
    if (n.lat == null || n.lon == null || !$(n.type === "WIFI" ? "map-wifi" : "map-ble").checked) continue;
    const color = n.type === "WIFI" ? (n.auth === "[ESS]" ? "#d29922" : "#4ea1ff") : "#b48cff";
    L.circleMarker([n.lat, n.lon], { radius: 5, color, weight: 1, fillOpacity: .7 })
      .bindPopup(`<b>${esc(n.ssid || "(sans nom)")}</b><br>${esc(n.mac)}<br>` +
        `${n.type === "WIFI" ? esc(n.auth) + ", voie " + n.channel : esc(mfgr(n.mfgr))}<br>` +
        `${n.best_rssi} dBm, vu ${n.seen} fois<br>${esc(n.last_seen)} UTC`)
      .addTo(layers[n.type]);
    pts.push([n.lat, n.lon]);
  }
  if (pts.length && !fitted) { map.fitBounds(pts, { maxZoom: 17, padding: [20, 20] }); fitted = true; }
  map.invalidateSize();
}

// ---- Commandes et réponses ----
async function sendCmd(cmd) {
  const device = $("c-device").value;
  if (!device) return alert("Aucun module connu.");
  const body = { device, cmd };
  if (cmd === "interval") {
    const v = $("c-interval").value;
    if (v === "") return alert("Indiquez un intervalle.");
    body.s = Number(v);
  }
  const li = document.createElement("li");
  li.className = "wait";
  li.textContent = `${new Date().toLocaleTimeString()} → ${device} ${JSON.stringify(body)}`;
  $("acks").prepend(li);
  try {
    const { rid } = await api("/api/cmd", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    li.textContent += ` (rid ${rid}, en attente de réponse)`;
    pending.set(rid, li);
    setTimeout(() => { if (pending.get(rid) === li) { li.className = "ko"; li.textContent += " — pas de réponse en 30 s"; pending.delete(rid); } }, 30000);
  } catch (e) { li.className = "ko"; li.textContent += " — " + e.message; }
}
async function refreshAcks() {
  const acks = await api("/api/acks?after=" + lastAck);
  for (const a of acks.reverse()) {
    lastAck = Math.max(lastAck, a.n);
    const ok = a.payload.ok === true;
    const text = `${new Date(a.received_at * 1000).toLocaleTimeString()} ← ${a.device} ${JSON.stringify(a.payload)}`;
    const li = pending.get(a.rid);
    if (li) { li.className = ok ? "ok" : "ko"; li.textContent = text; pending.delete(a.rid); }
    else { const n = document.createElement("li"); n.className = ok ? "ok" : "ko"; n.textContent = text; $("acks").prepend(n); }
    if (a.payload.cmd === "status") refreshSummary();
  }
}

// ---- Boucle de rafraîchissement ----
let busy = false;
async function tick() {
  if (busy || document.hidden) return;
  busy = true;
  try {
    await refreshSummary();
    await refreshAcks();
    if (activeTab === "nets") await refreshNets();
    else if (activeTab === "sessions") await refreshSessions();
    else if (activeTab === "map") await refreshMap();
    $("updated").textContent = "mis à jour " + new Date().toLocaleTimeString();
  } catch (e) {
    $("broker-dot").className = "dot bad";
    $("updated").textContent = "erreur : " + e.message;
  } finally { busy = false; }
}

let timer;
function schedule() { clearInterval(timer); if ($("auto").checked) timer = setInterval(tick, REFRESH_MS); }

document.querySelectorAll(".tabs button").forEach((b) => b.addEventListener("click", () => {
  document.querySelectorAll(".tabs button").forEach((x) => x.classList.toggle("active", x === b));
  document.querySelectorAll(".panel").forEach((p) => p.classList.toggle("active", p.id === "tab-" + b.dataset.tab));
  activeTab = b.dataset.tab;
  tick();
}));
document.querySelectorAll("#cmd-form button").forEach((b) => b.addEventListener("click", () => sendCmd(b.dataset.cmd)));
let debounce;
["f-type", "f-sort"].forEach((id) => $(id).addEventListener("change", () => { knownNets.clear(); refreshNets(); }));
$("f-q").addEventListener("input", () => { clearTimeout(debounce); debounce = setTimeout(() => { knownNets.clear(); refreshNets(); }, 300); });
$("map-wifi").addEventListener("change", refreshMap);
$("map-ble").addEventListener("change", refreshMap);
$("map-fit").addEventListener("click", () => { fitted = false; refreshMap(); });
$("auto").addEventListener("change", schedule);
document.addEventListener("visibilitychange", () => { if (!document.hidden) tick(); });

fetch("/static/company_ids.json").then((r) => r.json())
  .then((list) => list.forEach((c) => companies.set(c.code, c.name))).catch(() => {});
tick();
schedule();
