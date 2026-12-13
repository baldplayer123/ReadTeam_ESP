// Contexte commun aux onglets de la vue Commandes : état partagé, envoi des commandes et
// journal des ACKs. Une seule souscription aux événements du store et aux ACKs est faite ici ;
// les onglets s'abonnent via ctx.on() et sont défaits au démontage de la vue.
import { sendCommand, getAcks, getNetworks } from "../../api.js";
import { on, state } from "../../store.js";
import { clock, debounce, setBusy } from "../../ui/dom.js";
import { toast } from "../../ui/toast.js";
import { jobConsoleState, openJobConsole, reopenJobConsole } from "../../ui/jobConsole.js";

/* ------------------------------ référentiels ------------------------------ */
export const PRESETS = {
  fixed:   { interval: 300, wifi_passes: 2, ble_ms: 10000, passive_only: false },
  mobile:  { interval: 0, wifi_passes: 1, ble_ms: 5000, passive_only: false },
  stealth: { interval: 600, wifi_passes: 2, ble_ms: 5000, passive_only: true },
};

export const CMD_LABEL = {
  scan: "Scan", status: "État", config: "Réglages", interval: "Intervalle",
  pause: "Pause radio", resume: "Reprise radio", evil: "Evil Twin", deauth: "Deauth",
  pmkid: "PMKID", handshake: "Handshake", wps: "Scan WPS", sta: "Connexion STA", lan: "Inventaire LAN",
};

export const DOT = { wait: "", run: "warn", ok: "ok", bad: "bad", timeout: "bad" };
export const STATE_LABEL = { wait: "Envoi", run: "En cours", ok: "OK", bad: "Échec", timeout: "Sans réponse" };

// Un ack de fin de travail porte toujours "err" ("ESP_OK" en cas de succès).
export const ackOk = (p) => p.ok !== false && (!p.err || p.err === "ESP_OK");

export const fmtDur = (ms) => (ms == null ? "—"
  : `${(ms / 1000).toFixed(ms < 60000 ? 1 : 0).replace(".", ",")} s`);

export const fmtBle = (ms) => (!ms ? "off" : ms % 1000 === 0 ? `${ms / 1000} s` : `${ms} ms`);

export function cfgText(c) {
  const iv = c.interval == null ? "?" : c.interval === 0 ? "continu" : `${c.interval} s`;
  return `${iv} · ${c.wifi_passes ?? "?"} passe(s) · BLE ${fmtBle(c.ble_ms)}`
    + (c.passive_only ? " · passif" : "");
}

export function ackSummary(p) {
  if (!p || !p.cmd) return "réponse sans commande";
  switch (p.cmd) {
    case "capture":   // identifiants du portail Evil Twin (distinct des captures de hashs)
      return `${p.ssid || "réseau"} — identifiants ${p.user ?? "?"} / ${p.pass ?? "?"}`;
    case "job":
      return `Travail ${p.job || "?"} ${p.ok === false ? `en échec (${p.err || "?"})` : "terminé"}`;
    case "config":
      return cfgText(p);
    case "interval":
      return `intervalle ${p.s === 0 ? "continu" : `${p.s ?? "?"} s`}`;
    case "status": {
      const bits = [];
      if (p.fw) bits.push(`fw ${p.fw}`);
      if (p.rssi != null) bits.push(`${p.rssi} dBm`);
      if (p.queue != null) bits.push(`file ${p.queue}/${p.queue_max ?? "?"}`);
      if (p.radio) bits.push(`radio ${p.radio}`);
      if (p.up_s != null) bits.push(`uptime ${Math.floor(p.up_s / 60)} min`);
      return `état — ${bits.join(" · ") || "sans détail"}`;
    }
    case "evil":
      return `Portail « ${p.ssid ?? "?"} »`
        + `${p.ok === false ? " · refusé" : p.state === "pending" ? " · lancé" : ""}`;
    case "deauth":
      return `Deauth ${p.bssid ?? "?"} · canal ${p.ch ?? "?"}${p.sta ? ` · client ${p.sta}` : ""}`;
    case "pmkid":
      return p.ok
        ? `PMKID capturé sur ${p.ssid || p.bssid || "la cible"}`
        : `PMKID sans résultat sur ${p.ssid || p.bssid || "la cible"}`;
    case "handshake":
      return p.hash
        ? `Handshake capturé (${p.ssid || p.bssid || "cible"})`
        : `Handshake sans résultat (${p.ssid || p.bssid || "cible"})`;
    case "wps": {
      if (p.ok === false) return `scan WPS refusé (${p.err || "?"})`;
      const aps = Array.isArray(p.aps) ? p.aps.length : (p.found ?? 0);
      return `WPS ${p.bssid ?? "?"} · canal ${p.ch ?? "?"} · ${aps} AP`;
    }
    case "sta":
      return `connexion « ${p.ssid ?? "?"} »${p.ip ? ` · IP ${p.ip}` : ""}`;
    case "lan": {
      const hosts = Array.isArray(p.hosts) ? p.hosts.length : (p.found ?? 0);
      const open = Array.isArray(p.hosts)
        ? p.hosts.reduce((n, h) => n + (Array.isArray(h.ports) ? h.ports.length : 0), 0)
        : (p.open ?? 0);
      return `LAN ${p.ip ?? "?"} · ${hosts} hôte(s) · ${open} port(s)`
        + `${p.isolation ? ` · isolation ${p.isolation}` : ""}`;
    }
    default:
      return `${CMD_LABEL[p.cmd] || p.cmd}${p.state === "pending" ? " · lancé" : ""}`
        + `${p.err && p.err !== "ESP_OK" ? ` — ${p.err}` : ""}`;
  }
}

/* --------------------- relevé WPS (WSC 1.0, IE 221) --------------------- */
// L'ESP publie les valeurs brutes de l'IE 221 ; le rendu les traduit en libellés lisibles.
export const WPS_STATE = { 0x01: "non configuré", 0x02: "configuré" };
export const WPS_DP_ID = {
  0x0000: "PIN par défaut", 0x0001: "PIN saisi", 0x0002: "PIN machine",
  0x0003: "rekey", 0x0004: "bouton (PBC)", 0x0005: "PIN registrar",
};
const WPS_METHOD_BITS = [
  [0x0001, "USB"], [0x0002, "Ethernet"], [0x0004, "étiquette"], [0x0008, "écran"],
  [0x0010, "jeton NFC"], [0x0020, "jeton NFC intégré"], [0x0040, "interface NFC"],
  [0x0080, "bouton"], [0x0100, "clavier"],
];
// Bits composites de Config Methods (bouton/écran virtuel ou physique, P2P).
const WPS_METHOD_COMBOS = [
  [0x1000, "P2P"], [0x0280, "bouton virtuel"], [0x0480, "bouton physique"],
  [0x2008, "écran virtuel"], [0x4008, "écran physique"],
];

export function wpsMethods(mask) {
  const m = Number(mask) || 0;
  if (!m) return "—";
  const out = [];
  for (const [bit, label] of WPS_METHOD_BITS) if (m & bit) out.push(label);
  for (const [bits, label] of WPS_METHOD_COMBOS) if ((m & bits) === bits) out.push(label);
  return out.join(" · ") || `0x${m.toString(16).padStart(4, "0")}`;
}

// Version WPS : 0x10 -> « 1.0 ».
export function wpsVersion(v) {
  const n = Number(v) || 0;
  return n ? `${Math.floor(n / 16)}.${n % 16}` : "—";
}

export function wpsDpId(id) {
  const n = Number(id) || 0;
  return WPS_DP_ID[n] || `0x${n.toString(16).padStart(4, "0")}`;
}

/* ------------------------------- contexte ------------------------------- */
export function createContext(appCtx = {}) {
  const entries = [];          // journal des ACKs, du plus récent au plus ancien
  const pending = new Map();   // rid -> { entry, cmd, sentAt, long }
  const seen = new Set();      // numéros d'ACK déjà rendus
  const bus = new Map();       // événement local -> abonnés
  const recent = [];           // réseaux Wi-Fi vus récemment (sélecteurs des onglets)
  let lastN = 0;
  let total = 0;
  let seq = 0;
  let lastWps = null;

  /* --------------------------- bus local --------------------------- */
  function emit(ev, payload) {
    bus.get(ev)?.forEach((fn) => {
      try { fn(payload); } catch (e) { console.error(e); }
    });
  }

  function onEvent(ev, fn) {
    if (!bus.has(ev)) bus.set(ev, new Set());
    bus.get(ev).add(fn);
    return () => bus.get(ev)?.delete(fn);
  }

  /* --------------------------- journal --------------------------- */
  function addEntry(fields) {
    const entry = {
      key: `a${++seq}`, kind: "wait", label: "", text: "", title: "",
      time: "", device: "", rid: null, durMs: null, ...fields,
    };
    entry.title = entry.title || entry.text;
    entries.unshift(entry);
    emit("journal", { type: "add", entry });
    return entry;
  }

  function updateEntry(entry, kind, patch = {}) {
    if (kind) entry.kind = kind;
    Object.assign(entry, patch);
    emit("journal", { type: "update", entry });
  }

  const elapsed = (e) => Math.max(0, Date.now() - e.sentAt);

  // Solde la ligne d'un travail : filet de sécurité quand l'ACK de fin a été manqué.
  function settle(cmd, kind, text = "Travail terminé", extra = {}) {
    for (const [rid, e] of pending) {
      if (e.cmd !== cmd) continue;
      updateEntry(e.entry, kind, { text, durMs: elapsed(e), ...extra });
      pending.delete(rid);
      return true;
    }
    return false;
  }

  function pendingText(cmd, extra = {}) {
    switch (cmd) {
      case "evil": return `Portail « ${extra.ssid ?? "?"} »`;
      case "deauth": return `Deauth ${extra.bssid ?? "?"} · canal ${extra.ch ?? "?"}`;
      case "pmkid": return `PMKID ${extra.ssid ?? extra.bssid ?? "?"} · canal ${extra.ch ?? "?"}`;
      case "handshake": return `Handshake ${extra.ssid ?? extra.bssid ?? "?"} · canal ${extra.ch ?? "?"}`;
      case "wps": return `Scan WPS ${extra.bssid ?? "?"} · canal ${extra.ch ?? "?"}`;
      case "sta": return `Connexion « ${extra.ssid ?? "?"} »`;
      case "lan": return `Inventaire LAN « ${extra.ssid ?? "?"} »`;
      case "config": {
        const bits = [];
        if (extra.s != null) bits.push(extra.s === 0 ? "continu" : `${extra.s} s`);
        if (extra.wifi_passes != null) bits.push(`${extra.wifi_passes} passe(s)`);
        if (extra.ble_ms != null) bits.push(`BLE ${fmtBle(extra.ble_ms)}`);
        if (extra.passive_only != null) bits.push(extra.passive_only ? "passif" : "actif");
        return `Réglages — ${bits.join(" · ")}`;
      }
      case "interval": return `Intervalle ${extra.s === 0 ? "continu" : `${extra.s} s`}`;
      default: return CMD_LABEL[cmd] || cmd;
    }
  }

  function renderAck(a) {
    const p = a.payload || {};
    const ok = ackOk(p);
    if (a.n != null) {
      if (seen.has(a.n)) return;
      seen.add(a.n);
      lastN = Math.max(lastN, a.n);
    }

    if (p.cmd === "capture") {   // portail Evil Twin : identifiants saisis, pas un hash
      toast({ title: "Identifiants capturés", sub: `${p.ssid} — ${p.user}`, kind: "bad", ttl: 9000 });
      addEntry({
        kind: "bad", label: "Portail", cmd: "capture", text: ackSummary(p),
        time: clock(a.received_at), device: a.device, rid: a.rid,
      });
      return;
    }

    // Ligne « en attente » correspondant à cet acquittement.
    const entry = a.rid != null ? pending.get(a.rid) : null;
    if (entry) {
      if (p.state === "pending") {
        // Travail long : on affiche « en cours » et on neutralise le timeout 30 s.
        entry.long = true;
        updateEntry(entry.entry, "run", {
          text: ackSummary(p), device: a.device, time: clock(a.received_at), durMs: elapsed(entry),
        });
      } else {
        updateEntry(entry.entry, ok ? "ok" : "bad", {
          text: ackSummary(p), device: a.device, time: clock(a.received_at), rid: a.rid,
          durMs: a.received_at ? Math.max(0, a.received_at * 1000 - entry.sentAt) : elapsed(entry),
        });
        pending.delete(a.rid);
      }
    }

    // Fin d'un travail (l'ack « job » n'a pas de rid) : on solde la ligne du travail.
    if (p.cmd === "job" && p.job) {
      settle(p.job, ok ? "ok" : "bad", ackSummary(p), {
        device: a.device, time: clock(a.received_at),
      });
    }

    if (p.cmd === "config" && ok) emit("config", p);              // valeurs réellement retenues
    if (p.cmd === "wps" && p.state !== "pending") {               // relevé passif
      lastWps = p;
      emit("wps", p);
    }
    if (p.state !== "pending") {   // l'ack « pending » est un démarrage : le journal suffit
      toast({
        title: ok ? "Acquittement reçu" : "Commande en erreur",
        sub: `${a.device} — ${ackSummary(p)}`, kind: ok ? "ok" : "bad", ttl: 4000,
      });
    }
  }

  function handleJobConsole(payload) {
    emit("jobconsole", payload);
    // Le travail est fini : solder la ligne du journal même si l'ack a été manqué par le flux.
    const st = jobConsoleState();
    if (st.exists && st.ended && st.job) {
      settle(st.job, st.state === "ok" ? "ok" : "bad");
    }
  }

  /* ---------------------------- envoi ---------------------------- */
  async function send(cmd, extra = {}) {
    if (!state.deviceId) {
      toast({ title: "Aucun module", sub: "Sélectionnez un module.", kind: "warn" });
      return null;
    }
    const entry = addEntry({
      kind: "wait", cmd, text: pendingText(cmd, extra),
      time: clock(), device: state.deviceId, sentAt: Date.now(),
    });
    const sentAt = entry.sentAt;
    try {
      const { rid } = await sendCommand(state.deviceId, cmd, extra);
      entry.rid = rid;
      entry.title = `${pendingText(cmd, extra)} (rid ${rid})`;
      pending.set(rid, { entry, cmd, sentAt, long: false });
      emit("journal", { type: "update", entry });
      setTimeout(() => {
        const e = pending.get(rid);
        if (e && e.entry === entry && !e.long) {
          pending.delete(rid);
          updateEntry(entry, "timeout", { text: "Pas d'acquittement (30 s)", durMs: 30000 });
        }
      }, 30000);
      toast({
        title: "Commande envoyée", sub: `${CMD_LABEL[cmd] || cmd} · ${state.deviceId}`,
        kind: "ok", ttl: 2200,
      });
      return rid;
    } catch (e) {
      updateEntry(entry, "bad", { text: e.message, durMs: Date.now() - sentAt });
      toast({ title: "Commande refusée", sub: e.message, kind: "bad" });
      return null;
    }
  }

  // Retour immédiat : le bouton passe en « Envoi… » (désactivé) le temps de la requête.
  async function runCmd(btn, cmd, extra = {}) {
    const restore = setBusy(btn, "Envoi…");
    try {
      return await send(cmd, extra);
    } finally {
      restore();
    }
  }

  /* ------------------------ historique et réseaux ------------------------ */
  function forget() {
    seen.clear();
    lastN = 0;
  }

  async function reloadHistory() {
    try {
      const acks = await getAcks(0);
      const list = acks.slice(0, 60).reverse();   // du plus ancien au plus récent
      forget();
      entries.length = 0;
      total = acks.length;
      for (const a of list) {
        const p = a.payload || {};
        seen.add(a.n);
        lastN = Math.max(lastN, a.n);
        entries.unshift({
          key: `h${++seq}`, kind: ackOk(p) ? "ok" : "bad", label: "", cmd: p.cmd,
          text: ackSummary(p), title: ackSummary(p), time: clock(a.received_at),
          device: a.device, rid: a.rid, durMs: null,
        });
      }
      // Les lignes « en attente » dont le DOM a été remplacé ne sont plus suivies.
      pending.clear();
      emit("journal", { type: "reset" });
    } catch { /* serveur indisponible */ }
  }

  async function loadRecent() {
    try {
      const nets = await getNetworks({ type: "WIFI", limit: 200, sort: "last" });
      const seenMac = new Set();
      recent.length = 0;
      for (const n of nets) {
        if (seenMac.has(n.mac)) continue;
        seenMac.add(n.mac);
        recent.push(n);
      }
      emit("recent", recent);
    } catch { /* serveur indisponible */ }
  }
  const reloadRecent = debounce(loadRecent, 600);

  const recentByMac = (mac) => {
    const m = String(mac || "").toLowerCase();
    return m ? recent.find((n) => String(n.mac || "").toLowerCase() === m) || null : null;
  };

  /* ---------------------------- abonnements ---------------------------- */
  const offs = [
    on("ack", renderAck),
    on("jobconsole", handleJobConsole),
    on("summary", (s) => emit("summary", s)),
    on("device", (id) => emit("device", id)),
    on("net", reloadRecent),
    on("session", reloadRecent),
  ];

  // Durée courante des lignes encore en attente.
  const tick = setInterval(() => {
    for (const e of pending.values()) {
      updateEntry(e.entry, null, { durMs: elapsed(e) });
    }
  }, 1000);

  // Reprise de l'historique quand le flux temps réel n'est pas ouvert.
  const poll = setInterval(async () => {
    if (state.stream === "open") return;
    try {
      const acks = await getAcks(lastN);
      for (const a of acks.slice().reverse()) renderAck(a);
    } catch { /* ignore */ }
  }, 6000);

  loadRecent();
  reloadHistory();

  return {
    app: appCtx,
    state,
    deviceState(id = state.deviceId) {
      return (state.summary?.devices || []).find((d) => d.id === id)?.state || null;
    },
    on: onEvent,
    send,
    runCmd,
    console: {
      open: openJobConsole,
      reopen: reopenJobConsole,
      state: jobConsoleState,
    },
    journal: {
      entries,
      get total() { return total; },
      forget,
      reload: reloadHistory,
    },
    wps: {
      get last() { return lastWps; },
      clear() { lastWps = null; },
    },
    recent: {
      get list() { return recent; },
      byMac: recentByMac,
    },
    destroy() {
      offs.forEach((off) => off?.());
      clearInterval(tick);
      clearInterval(poll);
      bus.clear();
    },
  };
}
