// Console de travail (popup) : suivi temps réel d'un job radio (evil twin, sta, pause…).
// Fermer la popup ne détruit rien : l'état et les logs restent en mémoire et un bouton
// flottant permet de la rouvrir. Modulaire : registerJobPayloadHandler() pour les nouvelles features.
import { el, esc, clock } from "./dom.js";
import { on, emit } from "../store.js";
import { sendCommand, getAcks } from "../api.js";

let modal, chip, cur = null, timer = null, pollTimer = null;
let seenN = new Set(), lastN = 0;
const payloadHooks = new Set();

// Une feature peut brancher ses propres événements sur la console.
// Le hook reçoit (payload, { log, setState }) et renvoie true s'il a traité le message.
export function registerJobPayloadHandler(fn) {
  payloadHooks.add(fn);
  return () => payloadHooks.delete(fn);
}

function ensure() {
  if (modal) return;
  modal = el(`<div class="modal-backdrop" id="job-backdrop" hidden>
    <div class="modal" role="dialog" aria-modal="true" aria-labelledby="job-title">
      <div class="modal-head">
        <span class="dot" id="job-dot"></span>
        <div style="min-width:0">
          <h2 id="job-title">Travail</h2>
          <div class="muted" id="job-sub"></div>
        </div>
        <span class="spacer"></span>
        <span class="badge" id="job-badge">en cours</span>
        <span class="mono muted" id="job-timer">00:00</span>
        <button class="btn ghost icon" id="job-close" aria-label="Fermer">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>
        </button>
      </div>
      <div class="modal-body">
        <dl class="kv" id="job-fields"></dl>
        <div class="job-console" id="job-log" aria-live="polite"></div>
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
    <span class="dot"></span><span class="txt"></span>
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

function setState(kind, text) {
  if (!cur) return;
  cur.state = kind;
  modal.querySelector("#job-badge").className = "badge " + kind;
  modal.querySelector("#job-badge").textContent = text;
  modal.querySelector("#job-dot").className = "dot " + (kind === "ok" ? "ok" : kind === "bad" ? "bad" : "warn");
  chip.querySelector(".dot").className = "dot " + (kind === "ok" ? "ok" : kind === "bad" ? "bad" : "warn");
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
    const s = Math.floor((cur.endedAt - cur.started) / 1000);
    modal.querySelector("#job-timer").textContent =
      `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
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
    try { if (h(p, { log, setState }) === true) return; } catch { /* hook fautif ignoré */ }
  }
  if (p.cmd === "job" && p.job === cur.job) {
    const ok = p.ok !== false;
    setState(ok ? "ok" : "bad", ok ? "terminé" : "erreur");
    log(`Travail ${p.job} ${ok ? "terminé (ESP_OK)" : "en erreur : " + (p.err || "?")}`, ok ? "ok" : "bad");
    return;
  }
  if (p.cmd === "capture") {
    log(`Identifiants capturés — ${p.user} / ${p.pass}`, "bad");
    return;
  }
  if (p.cmd === "pmkid" && cur.job === "pmkid") {
    const cible = p.ssid || p.bssid || "cible";
    if (p.ok && p.hc22000) {
      log(`PMKID capturé — ${cible}`, "ok");
      log(p.hc22000);      // ligne Hashcat 22000, recopiable telle quelle
      setState("ok", "capturé");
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
    log(`Handshake capturé — BSSID ${p.bssid} · client ${p.sta}`, "ok");
    log(`Hashcat 22000 : ${p.hash}`, "ok");
    const lines = modal.querySelectorAll("#job-log .job-line");
    const line = lines[lines.length - 1];
    if (line) {
      line.style.cursor = "copy";
      line.title = "Cliquer pour copier le hash";
      line.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(p.hash);
          log("Hash copié dans le presse-papiers", "ok");
        } catch {
          log("Copie impossible : sélectionnez le hash à la main", "warn");
        }
      });
    }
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
    const s = Math.floor((Date.now() - cur.started) / 1000);
    modal.querySelector("#job-timer").textContent =
      `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
  };
  tick();
  timer = setInterval(tick, 1000);
}

export function openJobConsole({ job, title, subtitle = "", device, rid, fields = [] }) {
  ensure();
  cur = { job, title, subtitle, device, rid, fields, started: Date.now(), ended: false, state: "warn", logs: [] };
  modal.querySelector("#job-title").textContent = title;
  modal.querySelector("#job-sub").textContent = subtitle;
  modal.querySelector("#job-fields").innerHTML = fields
    .map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("");
  modal.querySelector("#job-log").innerHTML = "";
  modal.querySelector("#job-stop").disabled = false;
  modal.querySelector("#job-dismiss").disabled = true;
  setState("warn", "en cours");
  chip.hidden = false;
  chip.querySelector(".txt").textContent = `${title} — en cours`;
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
    ? { exists: true, job: cur.job, title: cur.title, ended: cur.ended, state: cur.state }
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
    const s = Math.floor(((cur.endedAt || Date.now()) - cur.started) / 1000);
    modal.querySelector("#job-timer").textContent =
      `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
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
