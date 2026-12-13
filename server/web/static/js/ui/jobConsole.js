// Console de travail (popup) : suivi temps réel d'un job radio (evil twin, capture WPA2, sta…).
// Fermer la popup ne détruit rien : l'état et les logs restent en mémoire et la pilule de la
// topbar permet de la rouvrir en un clic. Modulaire : registerJobPayloadHandler() pour les
// nouvelles features.
import { el, esc, clock, copyToClipboard } from "./dom.js";
import { on, emit } from "../store.js";
import { sendCommand, getAcks } from "../api.js";
import { toast } from "./toast.js";

let modal, cur = null, timer = null, pollTimer = null;
let seenN = new Set(), lastN = 0;
const payloadHooks = new Set();

const JOB_LABEL = {
  evil: "Evil Twin", capture: "Capture WPA2", deauth: "Deauth",
  pmkid: "PMKID", handshake: "Handshake", sta: "Connexion STA",
};
const DEFAULT_STEPS = ["Envoi au module", "En cours sur l'ESP", "Résultat"];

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
          <div class="block-title">Progression</div>
          <ol class="job-steps" id="job-steps"></ol>
          <div class="job-result" id="job-result" hidden></div>
        </section>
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
        <span class="muted small">« Fermer » masque la console (le suivi reste accessible depuis la topbar).</span>
        <button class="btn ghost" id="job-dismiss" disabled title="Efface le suivi (disponible à la fin du travail)">Fermer le suivi</button>
        <button class="btn" id="job-close2">Fermer</button>
      </div>
    </div>
  </div>`);
  document.body.appendChild(modal);

  const hide = () => { modal.hidden = true; };
  modal.querySelector("#job-close").addEventListener("click", hide);
  modal.querySelector("#job-close2").addEventListener("click", hide);
  modal.addEventListener("click", (e) => { if (e.target === modal) hide(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !modal.hidden) hide(); });
  modal.querySelector("#job-dismiss").addEventListener("click", dismissJobConsole);
  modal.querySelector("#job-stop").addEventListener("click", stopCurrentJob);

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

/* --------------------------- progression --------------------------- */
function renderSteps() {
  if (!cur) return;
  const host = modal.querySelector("#job-steps");
  host.innerHTML = cur.steps.map((s) => `<li class="jstep ${s.state}">
      <span class="js-dot" aria-hidden="true"></span>
      <span class="js-label">${esc(s.label)}</span>
    </li>`).join("");
  [...host.children].forEach((node, i) => {
    if (i === cur.step) node.setAttribute("aria-current", "step");
    else node.removeAttribute("aria-current");
  });
}

// Passe une étape à l'état demandé et solde les étapes précédentes encore actives.
function stepAdvance(index, state = "run", prev = "ok") {
  if (!cur) return;
  const n = cur.steps.length;
  if (index < 0 || index >= n) return;
  for (let i = 0; i < index; i++) {
    if (cur.steps[i].state === "run" || cur.steps[i].state === "wait") cur.steps[i].state = prev;
  }
  cur.steps[index].state = state;
  cur.step = index;
  renderSteps();
}

// Solde toutes les étapes ouvertes quand le travail se termine.
function finishSteps(kind) {
  if (!cur) return;
  const last = cur.steps.length - 1;
  for (let i = 0; i < cur.steps.length; i++) {
    if (i === last) cur.steps[i].state = kind;
    else if (cur.steps[i].state === "run") cur.steps[i].state = kind;
    else if (cur.steps[i].state === "wait") cur.steps[i].state = "skip";
  }
  cur.step = last;
  renderSteps();
}

function setResult(kind, text) {
  if (!cur) return;
  const node = modal.querySelector("#job-result");
  node.className = `job-result ${kind}`;
  node.innerHTML = `<span class="jr-k">Résultat</span><span class="jr-v">${esc(text)}</span>`;
  node.hidden = false;
  cur.result = { kind, text };
}

function setState(kind, text) {
  if (!cur) return;
  cur.state = kind;
  const badge = modal.querySelector("#job-badge");
  badge.className = "badge " + kind;
  badge.textContent = text;
  const dotCls = "dot " + (kind === "ok" ? "ok" : kind === "bad" ? "bad" : "warn");
  modal.querySelector("#job-dot").className = dotCls;
  if (kind === "ok" || kind === "bad") {
    cur.ended = true;
    cur.endedAt = Date.now();
    modal.querySelector("#job-stop").disabled = true;
    modal.querySelector("#job-dismiss").disabled = false;
    clearInterval(timer);
    timer = null;
    clearInterval(pollTimer);
    pollTimer = null;
    clearTimeout(cur.watchdog);
    cur.watchdog = null;
    const t = chrono(cur.endedAt - cur.started);
    modal.querySelector("#job-timer").textContent = t;
    finishSteps(kind);
    notify();
  }
}

function finishJob(kind, text) {
  if (!cur || cur.ended) return;
  setState(kind, text);
}

function armWatchdog(ms) {
  if (!cur || !ms) return;
  clearTimeout(cur.watchdog);
  cur.watchdog = setTimeout(() => {
    if (!cur || cur.ended) return;
    log("Délai dépassé sans réponse du module", "bad");
    setResult("bad", "Sans réponse — relancez l'action");
    finishJob("bad", "Sans réponse");
  }, ms);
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
    try { if (h(p, { log, setState, setResult, addArtifact, stepAdvance }) === true) return; } catch { /* hook fautif ignoré */ }
  }
  if (cur.job !== "capture" && p.state === "pending" && (a.rid == null || cur.rid == null || a.rid === cur.rid)) {
    stepAdvance(1, "run");
  }
  if (p.cmd === "job" && p.job === cur.job) {
    const ok = p.ok !== false;
    setState(ok ? "ok" : "bad", ok ? "Terminé" : "Échec");
    log(`Travail ${p.job} ${ok ? "terminé (ESP_OK)" : "en erreur : " + (p.err || "?")}`, ok ? "ok" : "bad");
    return;
  }
  if (p.cmd === "capture" && cur.job === "evil") {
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
    if (p.state === "pending") return;          // ack de commande : le travail vient de démarrer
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
      setResult("ok", "PMKID capturé — hash WPA*01*");
      setState("ok", "Capturé");
    } else {
      log(`Aucun PMKID reçu de ${cible} (AP sans KDE PMKID ou hors portée)`, "warn");
    }
    return;
  }
  if (p.cmd === "handshake" && cur.job === "handshake") {
    if (p.state === "pending") return;          // ack de commande : le travail vient de démarrer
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
    setResult("ok", "Handshake capturé — hash WPA*02*");
    setState("ok", "Capturé");
    return;
  }
  if (p.cmd === "sta" && cur.job === "sta" && a.rid === cur.rid && p.state !== "pending") {
    const ok = p.ok !== false && (!p.err || p.err === "ESP_OK");
    log(ok
      ? `Connecté à « ${p.ssid ?? "?"} »${p.ip ? ` — IP ${p.ip}` : ""}`
      : `Connexion refusée : ${p.err || "échec"}`, ok ? "ok" : "bad");
    setResult(ok ? "ok" : "bad", ok ? "Association réussie" : "Association refusée");
    setState(ok ? "ok" : "bad", ok ? "Connecté" : "Échec");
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
    modal.querySelector("#job-timer").textContent = chrono((cur.endedAt || Date.now()) - cur.started);
  };
  tick();
  timer = setInterval(tick, 1000);
}

// Libère les hooks et minuteurs du travail courant (avant remplacement ou fermeture définitive).
function disposeJob() {
  if (!cur) return;
  for (const off of cur.disposers) {
    try { off(); } catch { /* hook déjà retiré */ }
  }
  cur.disposers = [];
  clearTimeout(cur.watchdog);
  cur.watchdog = null;
}

export function openJobConsole({
  job, title, subtitle = "", device, rid = null, fields = [], steps = null, maxMs = 0,
}) {
  ensure();
  disposeJob();
  const jobObj = {
    job, title, subtitle, device, rid, fields,
    started: Date.now(), ended: false, state: "warn", logs: [], artifacts: [], result: null,
    steps: (steps && steps.length ? steps : DEFAULT_STEPS).map((label) => ({ label, state: "wait" })),
    step: 0, disposers: [], watchdog: null,
  };
  cur = jobObj;

  modal.querySelector("#job-title").textContent = title;
  modal.querySelector("#job-sub").textContent = subtitle;
  modal.querySelector("#job-fields").innerHTML = fields
    .map(([k, v]) => `<div class="job-field"><span class="jf-k">${esc(k)}</span><span class="jf-v">${esc(v)}</span></div>`)
    .join("");
  modal.querySelector("#job-artifact-list").innerHTML = "";
  modal.querySelector("#job-artifacts").hidden = true;
  modal.querySelector("#job-log").innerHTML = "";
  const resultNode = modal.querySelector("#job-result");
  resultNode.hidden = true;
  resultNode.textContent = "";
  modal.querySelector("#job-stop").disabled = false;
  modal.querySelector("#job-dismiss").disabled = true;
  stepAdvance(0, "run");
  setState("warn", "En cours");
  modal.hidden = false;
  seenN = new Set();
  lastN = 0;
  log(`Travail « ${job} » — suivi ouvert${rid != null ? " (rid " + rid + ")" : ""}`);
  startTimer();
  armWatchdog(maxMs);
  notify();
  catchUp();      // l'ack de fin peut arriver avant l'ouverture de la popup
  startPoll();    // filet si le flux SSE est coupé

  return {
    bindRid(value) {
      if (cur !== jobObj || value == null) return;
      jobObj.rid = value;
      log(`Commande acceptée par le serveur (rid ${value})`);
      notify();
    },
    // Branche un traitement d'acks propre à ce travail (retiré automatiquement à sa fermeture).
    onPayload(fn) {
      if (!fn) return;
      payloadHooks.add(fn);
      jobObj.disposers.push(() => payloadHooks.delete(fn));
    },
    log(msg, kind = "") { if (cur === jobObj) log(msg, kind); },
    setState(kind, text) { if (cur === jobObj) setState(kind, text); },
    setResult(kind, text) { if (cur === jobObj) setResult(kind, text); },
    stepAdvance(index, state = "run", prev = "ok") { if (cur === jobObj) stepAdvance(index, state, prev); },
    finish(kind, text) { if (cur === jobObj) finishJob(kind, text); },
  };
}

/* --------------------- capture WPA2 unifiée --------------------- */
// Une seule action : PMKID (WPA*01*) d'abord, puis handshake M1+M2 (WPA*02*) si besoin.
export function startCaptureJob({ device, bssid, ssid, ch, pmkidDur = 15, hsDur = 20 }) {
  if (!device) return null;
  const ctl = openJobConsole({
    job: "capture",
    title: `Capture WPA2 — ${ssid}`,
    subtitle: "PMKID auto puis Handshake M1+M2",
    device,
    steps: ["Envoi au module", "PMKID · WPA*01*", "Handshake · WPA*02*", "Résultat"],
    fields: [
      ["BSSID", bssid], ["SSID", ssid], ["Canal", String(ch)],
      ["PMKID", `${pmkidDur} s`], ["Handshake", `${hsDur} s`], ["Module", device],
    ],
    maxMs: (pmkidDur + hsDur + 120) * 1000,
  });
  const job = cur;
  const cap = { bssid, ssid, ch, pmkidDur, hsDur, phase: "pmkid", handshakeSent: false };

  const sendPhase = async (cmd, params, dur) => {
    try {
      const { rid } = await sendCommand(device, cmd, params);
      if (cur !== job || job.ended) return;
      job.rid = rid;
      log(`Commande « ${cmd} » envoyée — écoute ${dur} s (rid ${rid})`);
      if (cmd === "pmkid") {
        toast({ title: "Capture WPA2 lancée", sub: `${ssid} · canal ${ch}`, kind: "ok", ttl: 3000 });
      }
      notify();
    } catch (e) {
      if (cur !== job || job.ended) return;
      log(`Commande « ${cmd} » refusée : ${e.message}`, "bad");
      toast({ title: "Capture WPA2 refusée", sub: e.message, kind: "bad" });
      setResult("bad", "Envoi impossible");
      finishJob("bad", "Échec");
    }
  };

  const chainHandshake = () => {
    if (cur !== job || job.ended || cap.handshakeSent) return;
    cap.handshakeSent = true;
    cap.phase = "handshake";
    ctl.stepAdvance(2, "run", "ok");
    log("Phase 2/2 — handshake WPA2 M1+M2 (WPA*02*)");
    sendPhase("handshake", { bssid, ssid, ch, dur: hsDur }, hsDur);
  };

  ctl.onPayload((p) => {
    if (cur !== job || job.ended) return false;

    if (p.cmd === "pmkid") {
      if (p.state === "pending") {               // ack de commande : la phase démarre
        ctl.stepAdvance(1, "run");
        log("Écoute PMKID en cours sur l'ESP");
        return true;
      }
      if (p.ok && p.hc22000) {
        cap.phase = "done";
        ctl.stepAdvance(1, "ok");
        addArtifact({
          label: "Hash Hashcat 22000 · PMKID (WPA*01*)",
          value: p.hc22000,
          sub: [ssid ? `SSID « ${ssid} »` : "", bssid ? `BSSID ${bssid}` : ""].filter(Boolean).join(" · "),
          kind: "ok",
        });
        log(`PMKID capturé sur « ${ssid} »`, "ok");
        log("Hash WPA*01* prêt à copier (hashcat -m 22000).");
        setResult("ok", "PMKID capturé — hash WPA*01*");
        finishJob("ok", "Capturé");
        return true;
      }
      log("Aucun PMKID (WPA*01*) sur la cible — bascule sur le handshake.", "warn");
      ctl.stepAdvance(1, "skip");
      chainHandshake();
      return true;
    }

    if (p.cmd === "handshake") {
      if (p.state === "pending") {               // ack de commande : la phase démarre
        ctl.stepAdvance(2, "run");
        log("Écoute du handshake M1+M2 en cours sur l'ESP");
        return true;
      }
      if (cap.phase !== "handshake") return true;
      if (p.hash) {
        cap.phase = "done";
        ctl.stepAdvance(2, "ok");
        addArtifact({
          label: "Hash Hashcat 22000 · Handshake (WPA*02*)",
          value: p.hash,
          sub: [`BSSID ${p.bssid || bssid}`, `client ${p.sta || "?"}`].join(" · "),
          kind: "ok",
        });
        log(`Handshake capturé sur « ${ssid} » (client ${p.sta || "?"})`, "ok");
        log("Hash WPA*02* prêt à copier (hashcat -m 22000).");
        setResult("ok", "Handshake capturé — hash WPA*02*");
        finishJob("ok", "Capturé");
      } else {
        cap.phase = "done";
        log("Handshake non capturé (aucune paire M1+M2 reçue)", "bad");
        setResult("bad", "Aucun hash — ni WPA*01* ni WPA*02*");
        finishJob("bad", "Sans résultat");
      }
      return true;
    }

    if (p.cmd === "job" && (p.job === "pmkid" || p.job === "handshake")) {
      // Ack de fin de travail : le résultat est déjà traité, sinon on enchaîne / on solde.
      if (cap.phase === "done" || job.ended) return true;
      if (p.job === "pmkid") {
        cap.phase = "handshake";
        ctl.stepAdvance(1, "skip");
        chainHandshake();
      } else {
        log(`Travail handshake terminé sans paire M1+M2${p.err && p.err !== "ESP_OK" ? ` (${p.err})` : ""}`, "bad");
        setResult("bad", "Aucun hash — ni WPA*01* ni WPA*02*");
        finishJob("bad", "Sans résultat");
      }
      return true;
    }
    return false;
  });

  log("Phase 1/2 — capture PMKID (WPA*01*)");
  sendPhase("pmkid", { bssid, ssid, ch, dur: pmkidDur }, pmkidDur);
  return ctl;
}

export function jobConsoleState() {
  return cur
    ? {
      exists: true,
      job: cur.job,
      label: JOB_LABEL[cur.job] || cur.title,
      title: cur.title,
      rid: cur.rid,
      ended: cur.ended,
      state: cur.state,
      started: cur.started,
      endedAt: cur.endedAt || null,
      result: cur.result,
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
  modal.hidden = false;
  if (cur.ended) {
    modal.querySelector("#job-timer").textContent = chrono((cur.endedAt || Date.now()) - cur.started);
  } else {
    startTimer();
  }
}

// Arrêt demandé depuis la console ou la pilule de la topbar.
export async function stopCurrentJob() {
  if (!cur || cur.ended) return;
  const job = cur;
  try {
    await sendCommand(job.device, "resume");
    if (cur !== job) return;
    log("Arrêt demandé — reprise du scan (resume)", "warn");
  } catch (e) {
    if (cur !== job) return;
    log(`Arrêt impossible : ${e.message}`, "bad");
  }
  if (cur !== job || job.ended) return;
  setResult("bad", "Travail interrompu");
  finishJob("bad", "Arrêté");
}

// Effacement du suivi : uniquement depuis la popup ouverte (bouton, après la fin du travail).
export function dismissJobConsole() {
  if (!cur || !cur.ended) return;
  if (modal) modal.hidden = true;
  clearInterval(timer);
  clearInterval(pollTimer);
  timer = null;
  pollTimer = null;
  disposeJob();
  cur = null;
  notify();
}
