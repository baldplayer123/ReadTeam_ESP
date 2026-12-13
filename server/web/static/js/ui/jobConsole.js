// Console de travail (popup) : suivi temps réel d'un job radio (evil twin, pmkid, sta…).
// Fermer la popup ne détruit rien : l'état et les logs restent en mémoire et un bouton
// flottant permet de la rouvrir. Modulaire : registerJobPayloadHandler() pour les nouvelles features.
import { el, esc, clock, copyToClipboard } from "./dom.js";
import { on, emit } from "../store.js";
import { sendCommand, getAcks } from "../api.js";

let modal, chip, cur = null, timer = null, pollTimer = null;
let seenN = new Set(), lastN = 0;
const payloadHooks = new Set();

// Une feature peut brancher ses propres événements sur la console.
// Le hook reçoit (payload, { log, setState, addArtifact }) et renvoie true s'il a traité le message.
export function registerJobPayloadHandler(fn) {
  payloadHooks.add(fn);
  return () => payloadHooks.delete(fn);
}

function chrono(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

function ensure() {
  if (modal) return;
  modal = el(`<div class="modal-backdrop" id="job-backdrop" hidden>
    <div class="modal" role="dialog" aria-modal="true" aria-labelledby="job-title">
      <div class="modal-head">
        <span class="dot" id="job-dot"></span>
        <div class="mh-id">
          <h2 id="job-title">Travail</h2>
          <div class="muted small" id="job-sub"></div>
        </div>
        <span class="spacer"></span>
        <span class="badge" id="job-badge">En cours</span>
        <span class="job-chrono" id="job-timer" title="Temps écoulé">00:00</span>
        <button class="btn ghost icon" id="job-close" aria-label="Fermer">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>
        </button>
      </div>
      <div class="modal-body">
        <section class="job-block">
          <div class="block-title">Paramètres</div>
          <div class="job-fields" id="job-fields"></div>
        </section>
        <section class="job-block" id="job-artifacts" hidden>
          <div class="block-title">Artefacts capturés</div>
          <div class="job-artifact-list" id="job-artifact-list"></div>
        </section>
        <section class="job-block">
          <div class="block-title">Flux d'événements</div>
          <div class="job-console" id="job-log" aria-live="polite" role="log"></div>
        </section>
      </div>
      <div class="modal-foot">
        <button class="btn danger" id="job-stop">Arrêter le travail</button>
        <span class="spacer"></span>
        <span class="muted small">« Fermer » masque la console (le suivi reste accessible).</span>
        <button class="btn ghost" id="job-dismiss" disabled title="Efface le suivi (disponible à la fin du travail)">Fermer le suivi</button>
        <button class="btn" id="job-close2">Fermer</button>
      </div>
    </div>
  </div>`);
  chip = el(`<button class="job-chip" id="job-chip" hidden>
    <span class="dot"></span><span class="txt"></span><span class="job-chip-time"></span>
  </button>`);
  document.body.appendChild(modal);
  document.body.appendChild(chip);

  const hide = () => { modal.hidden = true; };
  modal.querySelector("#job-close").addEventListener("click", hide);
  modal.querySelector("#job-close2").addEventListener("click", hide);
  modal.addEventListener("click", (e) => { if (e.target === modal) hide(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !modal.hidden) hide(); });
  chip.addEventListener("click", reopenJobConsole);
  modal.querySelector("#job-dismiss").addEventListener("click", dismissJobConsole);
  modal.querySelector("#job-stop").addEventListener("click", async () => {
    if (!cur || cur.ended) return;
    try {
      await sendCommand(cur.device, "resume");
      log("Arrêt demandé (resume)");
    } catch (e) {
      log(`Arrêt impossible : ${e.message}`, "bad");
    }
  });

  on("ack", ingest);
}

function log(msg, kind = "") {
  if (!cur) return;
  const line = { t: clock(), m: msg, kind };
  cur.logs.push(line);
  const host = modal.querySelector("#job-log");
  host.appendChild(el(`<div class="job-line ${kind}"><span class="t">${esc(line.t)}</span><span class="m">${esc(line.m)}</span></div>`));
  host.scrollTop = host.scrollHeight;
}

// Met en avant un artefact copiable (identifiants portail, hash Hashcat…).
function addArtifact({ label, value, sub = "", kind = "" }) {
  if (!cur || value == null || value === "") return;
  const val = String(value);
  if (cur.artifacts.some((a) => a.value === val)) return;
  cur.artifacts.push({ label, value: val, sub, kind });
  const host = modal.querySelector("#job-artifact-list");
  const item = el(`<div class="ja-item ${kind}">
    <div class="ja-meta">
      <span class="ja-label">${esc(label)}</span>
      ${sub ? `<span class="ja-sub">${esc(sub)}</span>` : ""}
    </div>
    <div class="ja-value">
      <code class="ja-code">${esc(val)}</code>
      <button type="button" class="btn sm ja-copy" title="Copier la valeur">
        <span class="copy-label">Copier</span>
      </button>
    </div>
  </div>`);
  item.querySelector(".ja-copy").addEventListener("click", (e) => copyToClipboard(val, e.currentTarget));
  host.appendChild(item);
  modal.querySelector("#job-artifacts").hidden = false;
}

function setState(kind, text) {
  if (!cur) return;
  cur.state = kind;
  const badge = modal.querySelector("#job-badge");
  badge.className = "badge " + kind;
  badge.textContent = text;
  const dotCls = "dot " + (kind === "ok" ? "ok" : kind === "bad" ? "bad" : "warn");
  modal.querySelector("#job-dot").className = dotCls;
  chip.querySelector(".dot").className = dotCls;
  chip.querySelector(".txt").textContent = `${cur.title} — ${text}`;
  if (kind === "ok" || kind === "bad") {
    cur.ended = true;
    cur.endedAt = Date.now();
    modal.querySelector("#job-stop").disabled = true;
    modal.querySelector("#job-dismiss").disabled = false;
    clearInterval(timer);
    timer = null;
    clearInterval(pollTimer);
    pollTimer = null;
    const t = chrono(cur.endedAt - cur.started);
    modal.querySelector("#job-timer").textContent = t;
    chip.querySelector(".job-chip-time").textContent = t;
    notify();
  }
}

function ingest(a) {
  if (!cur) return;
  if (a.n != null) {
    if (seenN.has(a.n)) return;
    seenN.add(a.n);
    lastN = Math.max(lastN, a.n);
  }
  if (a.received_at != null && a.received_at * 1000 < cur.started - 3000) return;  // vieux ack d'un job précédent
  onAck(a);
}

async function catchUp() {
  try {
    const acks = await getAcks(0);
    for (const a of acks.slice().reverse()) ingest(a);
  } catch { /* serveur indisponible */ }
}

function startPoll() {
  clearInterval(pollTimer);
  pollTimer = setInterval(async () => {
    if (!cur || cur.ended) { clearInterval(pollTimer); pollTimer = null; return; }
    try {
      const acks = await getAcks(lastN);
      for (const a of acks.slice().reverse()) ingest(a);
    } catch { /* ignore */ }
  }, 5000);
}

function onAck(a) {
  if (!cur) return;
  const p = a.payload || {};
  for (const h of payloadHooks) {
    try { if (h(p, { log, setState, addArtifact }) === true) return; } catch { /* hook fautif ignoré */ }
  }
  if (p.cmd === "job" && p.job === cur.job) {
    const ok = p.ok !== false;
    setState(ok ? "ok" : "bad", ok ? "Terminé" : "Échec");
    log(`Travail ${p.job} ${ok ? "terminé (ESP_OK)" : "en erreur : " + (p.err || "?")}`, ok ? "ok" : "bad");
    return;
  }
  if (p.cmd === "capture") {
    addArtifact({
      label: "Identifiants du portail",
      value: `${p.user ?? "?"} / ${p.pass ?? "?"}`,
      sub: p.ssid ? `SSID « ${p.ssid} »` : "",
      kind: "bad",
    });
    log(`Identifiants capturés — ${p.user} / ${p.pass}`, "bad");
    return;
  }
  if (p.cmd === "pmkid" && cur.job === "pmkid") {
    const cible = p.ssid || p.bssid || "cible";
    if (p.ok && p.hc22000) {
      addArtifact({
        label: "Hash Hashcat 22000 · PMKID (WPA*01*)",
        value: p.hc22000,
        sub: [p.ssid ? `SSID « ${p.ssid} »` : "", p.bssid ? `BSSID ${p.bssid}` : ""].filter(Boolean).join(" · "),
        kind: "ok",
      });
      log(`PMKID capturé — ${cible}`, "ok");
      log("Ligne Hashcat 22000 prête à copier.");
      setState("ok", "Capturé");
    } else {
      log(`Aucun PMKID reçu de ${cible} (AP sans KDE PMKID ou hors portée)`, "warn");
    }
    return;
  }
  if (p.cmd === "handshake") {
    if (!p.hash) {
      log("Handshake non capturé (aucune paire M1+M2)", "warn");
      return;
    }
    addArtifact({
      label: "Hash Hashcat 22000 · Handshake (WPA*02*)",
      value: p.hash,
      sub: [`BSSID ${p.bssid ?? "?"}`, `client ${p.sta ?? "?"}`].join(" · "),
      kind: "ok",
    });
    log(`Handshake capturé — BSSID ${p.bssid} · client ${p.sta}`, "ok");
    log("Ligne Hashcat 22000 prête à copier.");
    return;
  }
  if (a.rid != null && cur.rid != null && a.rid === cur.rid) {
    log(`Commande acquittée${p.state ? " — " + p.state : ""}${p.err ? " — " + p.err : ""}`, p.err ? "bad" : "");
  }
}

function startTimer() {
  clearInterval(timer);
  const tick = () => {
    if (!cur) return;
    const t = chrono((cur.endedAt || Date.now()) - cur.started);
    modal.querySelector("#job-timer").textContent = t;
    chip.querySelector(".job-chip-time").textContent = t;
  };
  tick();
  timer = setInterval(tick, 1000);
}

export function openJobConsole({ job, title, subtitle = "", device, rid, fields = [] }) {
  ensure();
  cur = {
    job, title, subtitle, device, rid, fields,
    started: Date.now(), ended: false, state: "warn", logs: [], artifacts: [],
  };
  modal.querySelector("#job-title").textContent = title;
  modal.querySelector("#job-sub").textContent = subtitle;
  modal.querySelector("#job-fields").innerHTML = fields
    .map(([k, v]) => `<div class="job-field"><span class="jf-k">${esc(k)}</span><span class="jf-v">${esc(v)}</span></div>`)
    .join("");
  modal.querySelector("#job-artifact-list").innerHTML = "";
  modal.querySelector("#job-artifacts").hidden = true;
  modal.querySelector("#job-log").innerHTML = "";
  modal.querySelector("#job-stop").disabled = false;
  modal.querySelector("#job-dismiss").disabled = true;
  setState("warn", "En cours");
  chip.hidden = false;
  chip.querySelector(".txt").textContent = `${title} — En cours`;
  modal.hidden = false;
  seenN = new Set();
  lastN = 0;
  log(`Commande « ${job} » envoyée${rid != null ? " (rid " + rid + ")" : ""}`);
  startTimer();
  notify();
  catchUp();      // l'ack de fin peut arriver avant l'ouverture de la popup
  startPoll();    // filet si le flux SSE est coupé
}

export function jobConsoleState() {
  return cur
    ? {
      exists: true, job: cur.job, title: cur.title, rid: cur.rid,
      ended: cur.ended, state: cur.state, started: cur.started, endedAt: cur.endedAt || null,
    }
    : { exists: false };
}

function notify() {
  emit("jobconsole", jobConsoleState());
}

// Rouvre la console existante avec sa progression intacte.
export function reopenJobConsole() {
  if (!cur) return;
  ensure();
  chip.hidden = false;
  modal.hidden = false;
  if (cur.ended) {
    const t = chrono((cur.endedAt || Date.now()) - cur.started);
    modal.querySelector("#job-timer").textContent = t;
    chip.querySelector(".job-chip-time").textContent = t;
  } else {
    startTimer();
  }
}

// Effacement du suivi : uniquement depuis la popup ouverte (bouton, après la fin du travail).
export function dismissJobConsole() {
  if (!cur || !cur.ended) return;
  if (modal) modal.hidden = true;
  if (chip) chip.hidden = true;
  clearInterval(timer);
  clearInterval(pollTimer);
  timer = null;
  pollTimer = null;
  cur = null;
  notify();
}
