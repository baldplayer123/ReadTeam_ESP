// Vue Commandes : poste de pilotage (scan, radio) + opérations radio + journal des ACKs.
// N'utilise que les commandes existantes : scan, status, config, interval, pause, resume,
// evil (portail captif), deauth, pmkid, handshake, wps (détection passive des paramètres WPS),
// sta, lan (inventaire du LAN local), purge.
// Le suivi passe par la console de travail.
import { sendCommand, getAcks, clearData, getNetworks } from "../api.js";
import { on, state } from "../store.js";
import { esc, clock, num, debounce, setBusy, armButton, disarmButton, wpa2CaptureSupport } from "../ui/dom.js";
import { toast } from "../ui/toast.js";
import { openJobConsole, reopenJobConsole, jobConsoleState } from "../ui/jobConsole.js";

const PRESETS = {
  fixed:   { interval: 300, wifi_passes: 2, ble_ms: 10000, passive_only: false },
  mobile:  { interval: 0, wifi_passes: 1, ble_ms: 5000, passive_only: false },
  stealth: { interval: 600, wifi_passes: 2, ble_ms: 5000, passive_only: true },
};

const CMD_LABEL = {
  scan: "Scan", status: "État", config: "Réglages", interval: "Intervalle",
  pause: "Pause radio", resume: "Reprise radio", evil: "Evil Twin", deauth: "Deauth",
  pmkid: "PMKID", handshake: "Handshake", wps: "Scan WPS", sta: "Connexion STA", lan: "Inventaire LAN",
};

const DOT = { wait: "", run: "warn", ok: "ok", bad: "bad", timeout: "bad" };
const STATE_LABEL = { wait: "Envoi", run: "En cours", ok: "OK", bad: "Échec", timeout: "Sans réponse" };

// Un ack de fin de travail porte toujours "err" ("ESP_OK" en cas de succès).
const ackOk = (p) => p.ok !== false && (!p.err || p.err === "ESP_OK");
const fmtDur = (ms) => (ms == null ? "—"
  : `${(ms / 1000).toFixed(ms < 60000 ? 1 : 0).replace(".", ",")} s`);
const fmtBle = (ms) => (!ms ? "off" : ms % 1000 === 0 ? `${ms / 1000} s` : `${ms} ms`);

function cfgText(c) {
  const iv = c.interval == null ? "?" : c.interval === 0 ? "continu" : `${c.interval} s`;
  return `${iv} · ${c.wifi_passes ?? "?"} passe(s) · BLE ${fmtBle(c.ble_ms)}`
    + (c.passive_only ? " · passif" : "");
}

function ackSummary(p) {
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

export function mount(root, ctx) {
  root.innerHTML = `
    <div class="section-head">
      <span class="section-title">Pilotage</span>
      <span class="muted small">Session de scan et état de la radio</span>
    </div>
    <div class="grid cols-2">
      <div class="card">
        <div class="card-head">
          <h2>Session de scan</h2>
          <span class="spacer"></span>
          <span class="badge" id="cm-cfg-badge">réglages</span>
        </div>
        <div class="card-body stack">
          <div class="seg block" id="cm-presets" role="radiogroup" aria-label="Présets de session">
            <button type="button" role="radio" data-preset="fixed" aria-checked="false">Fixe <span class="seg-sub">300 s</span></button>
            <button type="button" role="radio" data-preset="mobile" aria-checked="false">Mobile continu</button>
            <button type="button" role="radio" data-preset="stealth" aria-checked="false">Furtif passif</button>
          </div>
          <div class="cfg-grid">
            <div class="cfg-field">
              <label class="cfg-k" for="cm-interval">Intervalle</label>
              <input id="cm-interval" type="number" min="0" max="3600" step="30" placeholder="0 = continu">
              <span class="cfg-h">0 ou 60 à 3600 s</span>
            </div>
            <div class="cfg-field">
              <label class="cfg-k" for="cm-passes">Passes Wi-Fi</label>
              <select id="cm-passes" title="Passes Wi-Fi par session">
                <option value="1">1 passe</option>
                <option value="2" selected>2 passes</option>
                <option value="3">3 passes</option>
              </select>
              <span class="cfg-h">balayage 2,4/5 GHz</span>
            </div>
            <div class="cfg-field">
              <label class="cfg-k" for="cm-ble">Durée BLE</label>
              <select id="cm-ble" title="Durée du scan BLE par session">
                <option value="0">BLE off</option>
                <option value="3000">3 s</option>
                <option value="5000">5 s</option>
                <option value="10000" selected>10 s</option>
                <option value="20000">20 s</option>
              </select>
              <span class="cfg-h">écoute Bluetooth</span>
            </div>
            <div class="cfg-field">
              <span class="cfg-k">Émission</span>
              <label class="check pill" for="cm-passive" title="Aucune émission : Wi-Fi et BLE en écoute passive">
                <input type="checkbox" id="cm-passive"> Écoute passive
              </label>
              <span class="cfg-h">aucune trame émise</span>
            </div>
          </div>
          <div class="row">
            <button class="btn primary" data-cmd="scan">Scanner maintenant</button>
            <button class="btn" data-cmd="status">Demander l'état</button>
            <span class="spacer"></span>
            <button class="btn" data-cmd="config">Appliquer les réglages</button>
          </div>
          <p class="note">Les réglages sont écrits en NVS sur le module et relus au démarrage. Un préset remplit le formulaire puis applique la configuration.</p>
        </div>
      </div>
      <div class="card">
        <div class="card-head">
          <h2>Radio</h2>
          <span class="spacer"></span>
          <span class="badge acc">F15</span>
        </div>
        <div class="card-body stack">
          <div class="row">
            <button class="btn" data-cmd="pause">Pause</button>
            <button class="btn" data-cmd="resume">Reprendre</button>
          </div>
          <p class="note">« Pause » laisse la radio au repos (scan suspendu) jusqu'à « Reprendre ». « Reprendre » interrompt aussi tout travail radio en cours.</p>
        </div>
      </div>
    </div>

    <div class="section-head">
      <span class="section-title">Opérations radio</span>
      <span class="spacer"></span>
      <span class="muted small">Evil Twin · Deauth · PMKID · Handshake · Connexion STA</span>
    </div>
    <div class="lab-grid">
      <div class="card">
        <div class="card-head"><h2>Evil Twin</h2></div>
        <div class="card-body stack">
          <div class="cfg-grid">
            <div class="cfg-field wide">
              <label class="cfg-k" for="cm-evil">SSID à cloner</label>
              <div class="cfg-inline">
                <select id="cm-evil-pick" title="SSID vus lors des derniers scans"></select>
                <input id="cm-evil" placeholder="saisie libre" style="flex:1;min-width:140px">
              </div>
              <span class="cfg-h">nom diffusé par le portail</span>
            </div>
            <div class="cfg-field">
              <label class="cfg-k" for="cm-evil-dur">Durée</label>
              <select id="cm-evil-dur" title="Durée">
                <option value="120">2 min</option>
                <option value="300">5 min</option>
                <option value="600" selected>10 min</option>
                <option value="1800">30 min</option>
              </select>
              <span class="cfg-h">portail actif</span>
            </div>
          </div>
          <div class="row">
            <button class="btn danger" id="cm-evil-run">Lancer le portail</button>
            <span class="spacer"></span>
            <span class="muted small">192.168.4.1</span>
          </div>
          <p class="note">SoftAP ouvert avec DNS captif (192.168.4.1) : ouverture automatique du portail sur les clients connectés.</p>
        </div>
      </div>
      <div class="stack">
        <div class="card">
          <div class="card-head"><h2>Deauth</h2></div>
          <div class="card-body stack">
            <div class="cfg-grid">
              <div class="cfg-field wide">
                <label class="cfg-k" for="cm-bssid">BSSID cible</label>
                <div class="cfg-inline">
                  <select id="cm-bssid-pick" title="Réseaux vus lors des derniers scans"></select>
                  <input id="cm-bssid" placeholder="aa:bb:cc:dd:ee:ff" style="flex:1;min-width:140px">
                </div>
                <span class="cfg-h">point d'accès visé</span>
              </div>
              <div class="cfg-field">
                <label class="cfg-k" for="cm-ch">Canal</label>
                <input id="cm-ch" type="number" min="1" max="196" placeholder="1–196">
                <span class="cfg-h">canal du BSSID</span>
              </div>
              <div class="cfg-field">
                <label class="cfg-k" for="cm-sta">Client</label>
                <input id="cm-sta" placeholder="optionnel">
                <span class="cfg-h">MAC ou diffusion</span>
              </div>
              <div class="cfg-field">
                <label class="cfg-k" for="cm-deauth-dur">Durée</label>
                <select id="cm-deauth-dur" title="Durée">
                  <option value="10">10 s</option>
                  <option value="15" selected>15 s</option>
                  <option value="30">30 s</option>
                  <option value="60">60 s</option>
                </select>
                <span class="cfg-h">rafales 802.11</span>
              </div>
            </div>
            <div class="row">
              <button class="btn danger" id="cm-deauth-run">Lancer le Deauth</button>
            </div>
            <p class="note">Rafales de désauthentification sur le canal du BSSID. Le scan est suspendu pendant le travail.</p>
          </div>
        </div>
        <div class="card">
          <div class="card-head"><h2>Connexion STA</h2></div>
          <div class="card-body stack">
            <div class="cfg-grid">
              <div class="cfg-field wide">
                <label class="cfg-k" for="cm-ssid">SSID à joindre</label>
                <div class="cfg-inline">
                  <select id="cm-ssid-pick" title="SSID vus lors des derniers scans"></select>
                  <input id="cm-ssid" placeholder="saisie libre" style="flex:1;min-width:140px">
                </div>
                <span class="cfg-h">réseau cible</span>
              </div>
              <div class="cfg-field">
                <label class="cfg-k" for="cm-pass">Mot de passe</label>
                <input id="cm-pass" type="password" placeholder="vide = ouvert" autocomplete="new-password">
                <span class="cfg-h">63 caractères max</span>
              </div>
              <div class="cfg-field">
                <label class="cfg-k" for="cm-lan-dur">Durée de l'audit LAN</label>
                <select id="cm-lan-dur" title="Durée de l'inventaire après le bail DHCP">
                  <option value="30">30 s</option>
                  <option value="60" selected>60 s</option>
                  <option value="90">90 s</option>
                  <option value="120">120 s</option>
                </select>
                <span class="cfg-h">découverte ARP + ports</span>
              </div>
            </div>
            <div class="row">
              <button class="btn" data-cmd="sta">Rejoindre</button>
              <button class="btn primary" id="cm-lan-run" title="Se connecter puis inventorier le LAN local (résumé JSON seulement)">Inventaire LAN</button>
            </div>
            <p class="note">Suspend le scan le temps d'obtenir une IP, puis rend la main. « Inventaire LAN » enchaîne sur la découverte des hôtes du réseau local (ARP plafonné à /24) et un sondage des ports usuels. Seuls l'IP, le masque, la passerelle, les DNS et un résumé JSON (hôtes, ports, isolation) remontent par la 4G : aucun trafic n'est relayé.</p>
          </div>
        </div>
      </div>
      <div class="card lab-span">
        <div class="card-head">
          <h2>Captures WPA2</h2>
          <span class="spacer"></span>
          <span class="muted small mono">hashcat -m 22000</span>
        </div>
        <div class="card-body stack">
          <div class="cfg-grid">
            <div class="cfg-field wide">
              <label class="cfg-k" for="cm-cap-pick">Réseau récent</label>
              <select id="cm-cap-pick" title="Réseaux Wi-Fi vus récemment, SSID visible et canal connu"></select>
              <span class="cfg-h">remplit le BSSID, le SSID et le canal</span>
            </div>
            <div class="cfg-field">
              <label class="cfg-k" for="cm-cap-bssid">BSSID</label>
              <input id="cm-cap-bssid" class="mono" placeholder="aa:bb:cc:dd:ee:ff">
              <span class="cfg-h">point d'accès visé</span>
            </div>
            <div class="cfg-field">
              <label class="cfg-k" for="cm-cap-ssid">SSID</label>
              <input id="cm-cap-ssid" placeholder="nom en clair">
              <span class="cfg-h">exigé pour la capture</span>
            </div>
            <div class="cfg-field">
              <label class="cfg-k" for="cm-cap-ch">Canal</label>
              <input id="cm-cap-ch" type="number" min="1" max="196" placeholder="1–196">
              <span class="cfg-h">canal du BSSID</span>
            </div>
            <div class="cfg-field">
              <label class="cfg-k" for="cm-pmkid-dur">Durée PMKID</label>
              <select id="cm-pmkid-dur" title="Durée d'écoute du PMKID">
                <option value="10">10 s</option>
                <option value="15" selected>15 s</option>
                <option value="20">20 s</option>
                <option value="30">30 s</option>
                <option value="60">60 s</option>
              </select>
              <span class="cfg-h">hash WPA*01*</span>
            </div>
            <div class="cfg-field">
              <label class="cfg-k" for="cm-hs-dur">Durée Handshake</label>
              <select id="cm-hs-dur" title="Durée d'écoute du handshake M1+M2">
                <option value="10">10 s</option>
                <option value="15">15 s</option>
                <option value="20" selected>20 s</option>
                <option value="30">30 s</option>
                <option value="60">60 s</option>
              </select>
              <span class="cfg-h">hash WPA*02*</span>
            </div>
          </div>
          <p class="note" id="cm-cap-compat" role="status" aria-live="polite">Choisissez un réseau récent ou saisissez une cible manuelle.</p>
          <div class="row">
            <button class="btn primary cap-run" id="cm-pmkid-run" title="Capturer un PMKID seul (hash WPA*01*)">
              <span class="cap-txt">Capturer PMKID</span><span class="cap-tag">WPA*01*</span>
            </button>
            <button class="btn primary cap-run" id="cm-hs-run" title="Capturer un handshake WPA2 M1+M2 seul (hash WPA*02*)">
              <span class="cap-txt">Capturer Handshake</span><span class="cap-tag">WPA*02*</span>
            </button>
          </div>
          <p class="note">Deux travaux indépendants sur la même cible : « Capturer PMKID » écoute uniquement le PMKID (EAPOL M1, hash WPA*01*) et « Capturer Handshake » uniquement la paire M1+M2 (hash WPA*02*). Aucun enchaînement automatique : chaque console de travail affiche le format attendu et rend le hash copiable en un clic.</p>
        </div>
      </div>
      <div class="card lab-span">
        <div class="card-head">
          <h2>Détection WPS</h2>
          <span class="spacer"></span>
          <span class="muted small mono">IE 221 · WPS 1.0</span>
        </div>
        <div class="card-body stack">
          <div class="cfg-grid">
            <div class="cfg-field wide">
              <label class="cfg-k" for="cm-wps-pick">Réseau récent</label>
              <select id="cm-wps-pick" title="Réseaux Wi-Fi vus récemment, SSID visible et canal connu"></select>
              <span class="cfg-h">remplit le BSSID et le canal</span>
            </div>
            <div class="cfg-field">
              <label class="cfg-k" for="cm-wps-bssid">BSSID</label>
              <input id="cm-wps-bssid" class="mono" placeholder="aa:bb:cc:dd:ee:ff">
              <span class="cfg-h">AP visé, classé en tête</span>
            </div>
            <div class="cfg-field">
              <label class="cfg-k" for="cm-wps-ch">Canal</label>
              <input id="cm-wps-ch" type="number" min="1" max="196" placeholder="1–196">
              <span class="cfg-h">canal écouté</span>
            </div>
            <div class="cfg-field">
              <label class="cfg-k" for="cm-wps-dur">Durée d'écoute</label>
              <select id="cm-wps-dur" title="Fenêtre d'écoute passive">
                <option value="10">10 s</option>
                <option value="20" selected>20 s</option>
                <option value="30">30 s</option>
                <option value="60">60 s</option>
              </select>
              <span class="cfg-h">aucune émission</span>
            </div>
          </div>
          <div class="row">
            <button class="btn primary" id="cm-wps-run" title="Écouter les beacons du canal et relever les paramètres WPS (aucune émission)">Scanner WPS</button>
            <span class="spacer"></span>
            <span class="muted small">passif · sans association</span>
          </div>
          <div class="wps-result" id="cm-wps-result" hidden></div>
          <p class="note">Écoute passive des beacons et réponses de sonde du canal : l'IE 221 (WPS 1.0) donne la version, l'état, le Selected Registrar, le Device Password ID, les Config Methods, le fabricant, le modèle, le nom d'appareil et le verrouillage AP Setup Locked. Le scan est suspendu, aucune trame n'est émise et aucune association n'est tentée.</p>
        </div>
      </div>
    </div>

    <div class="section-head">
      <span class="section-title">Maintenance</span>
      <span class="spacer"></span>
      <span class="badge bad">destructif</span>
    </div>
    <div class="card">
      <div class="card-head"><h2>Données collectées</h2></div>
      <div class="card-body stack">
        <div class="row">
          <span class="muted">Actuellement :</span>
          <span class="mono" id="cm-counts">—</span>
        </div>
        <div class="row">
          <label class="sr-only" for="cm-scope">Périmètre</label>
          <select id="cm-scope">
            <option value="captures">Captures (réseaux, observations, sessions)</option>
            <option value="commands">Journal des commandes</option>
            <option value="all">Tout effacer</option>
          </select>
          <input id="cm-confirm" type="text" placeholder="Tapez EFFACER pour confirmer" autocomplete="off" style="flex:1;min-width:220px">
          <button class="btn danger" id="cm-clear" disabled>Purger</button>
        </div>
        <p class="note">Suppression définitive en base SQLite. Les modules ne sont pas supprimés.</p>
      </div>
    </div>

    <div class="section-head">
      <span class="section-title">Journal</span>
      <span class="muted small" id="cm-count"></span>
      <span class="spacer"></span>
      <span class="muted small">60 derniers acquittements</span>
    </div>
    <div class="card">
      <div class="ack-head" aria-hidden="true">
        <span>Statut</span><span>Heure</span><span>Durée</span><span>Commande</span>
        <span>Résumé du payload</span><span>Module</span><span></span>
      </div>
      <div id="cm-log" class="ack-list" role="log" aria-live="polite"></div>
    </div>`;

  const pending = new Map();   // rid -> { row, cmd, sentAt, long }
  const seen = new Set();
  let lastN = 0;
  let recent = [];             // réseaux Wi-Fi vus récemment (pour les sélecteurs)
  let cfgTouched = false;

  const logHost = root.querySelector("#cm-log");
  const iv = root.querySelector("#cm-interval");
  const passes = root.querySelector("#cm-passes");
  const bleSel = root.querySelector("#cm-ble");
  const passive = root.querySelector("#cm-passive");

  /* --------------------------- journal ACKs --------------------------- */
  function rowEl({ kind = "wait", label, cmd, text, time, device, rid, sentAt }) {
    const row = document.createElement("div");
    row.className = `ack-row ${kind}`;
    if (rid != null) row.dataset.rid = String(rid);
    if (sentAt != null) row.dataset.sent = String(sentAt);
    row.innerHTML = `
      <span class="ack-state"><span class="dot ${DOT[kind] || ""}"></span>${esc(label || STATE_LABEL[kind] || "")}</span>
      <span class="ack-time mono">${esc(time || "—")}</span>
      <span class="ack-dur mono">—</span>
      <span class="ack-cmd mono">${esc(cmd || "—")}</span>
      <span class="ack-txt" title="${esc(text || "")}">${esc(text || "")}</span>
      <span class="ack-dev mono">${esc(device || "")}</span>
      <button type="button" class="btn ghost sm ack-open" hidden>Console</button>`;
    return row;
  }

  function setRow(row, kind, { label, text, device, time, rid } = {}) {
    row.className = `ack-row ${kind}`;
    row.querySelector(".ack-state").innerHTML =
      `<span class="dot ${DOT[kind] || ""}"></span>${esc(label || STATE_LABEL[kind] || "")}`;
    if (text != null) {
      const t = row.querySelector(".ack-txt");
      t.textContent = text;
      t.title = text;
    }
    if (device) row.querySelector(".ack-dev").textContent = device;
    if (time) row.querySelector(".ack-time").textContent = time;
    if (rid != null) row.dataset.rid = String(rid);
  }

  function setDur(row, ms) { row.querySelector(".ack-dur").textContent = fmtDur(ms); }
  function elapsed(e) { return Math.max(0, Date.now() - e.sentAt); }

  // Affiche le bouton « Console » des lignes rattachées au suivi en mémoire.
  function syncConsoleButtons() {
    const st = jobConsoleState();
    for (const b of logHost.querySelectorAll(".ack-open")) {
      const rid = b.parentElement.dataset.rid;
      const open = st.exists && rid != null && String(st.rid) === rid;
      b.hidden = !open;
      if (open) {
        b.title = `${st.title} — ${st.ended ? "terminé" : "en cours"}`;
        b.dataset.job = st.job || "";
      }
    }
  }

  logHost.addEventListener("click", (e) => {
    const b = e.target.closest(".ack-open");
    if (b) reopenJobConsole();
  });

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
      logHost.prepend(rowEl({
        kind: "bad", label: "Portail", cmd: "capture", text: ackSummary(p),
        time: clock(a.received_at), device: a.device, rid: a.rid,
      }));
      syncConsoleButtons();
      return;
    }

    // Ligne « en attente » correspondant à cet acquittement.
    const entry = a.rid != null ? pending.get(a.rid) : null;
    if (entry) {
      if (p.state === "pending") {
        // Travail long : on affiche « en cours » et on neutralise le timeout 30 s.
        entry.long = true;
        setRow(entry.row, "run", { text: ackSummary(p), device: a.device, time: clock(a.received_at) });
        setDur(entry.row, elapsed(entry));
      } else {
        setRow(entry.row, ok ? "ok" : "bad", {
          text: ackSummary(p), device: a.device, time: clock(a.received_at), rid: a.rid,
        });
        setDur(entry.row, a.received_at ? Math.max(0, a.received_at * 1000 - entry.sentAt) : elapsed(entry));
        pending.delete(a.rid);
      }
    }

    // Fin d'un travail (l'ack « job » n'a pas de rid) : on solde la ligne du travail.
    if (p.cmd === "job") {
      for (const [rid, e] of pending) {
        if (e.cmd === p.job) {
          setRow(e.row, ok ? "ok" : "bad", { text: ackSummary(p), device: a.device, time: clock(a.received_at) });
          setDur(e.row, a.received_at ? Math.max(0, a.received_at * 1000 - e.sentAt) : elapsed(e));
          pending.delete(rid);
          break;
        }
      }
    }

    if (p.cmd === "config" && ok) fillCfg(p);              // valeurs réellement retenues
    if (p.cmd === "wps" && p.state !== "pending") renderWpsPanel(p);   // relevé passif
    syncConsoleButtons();
    if (p.state !== "pending") {   // l'ack « pending » est un démarrage : le journal suffit
      toast({
        title: ok ? "Acquittement reçu" : "Commande en erreur",
        sub: `${a.device} — ${ackSummary(p)}`, kind: ok ? "ok" : "bad", ttl: 4000,
      });
    }
  }

  async function send(cmd, extra = {}) {
    if (!state.deviceId) {
      toast({ title: "Aucun module", sub: "Sélectionnez un module.", kind: "warn" });
      return null;
    }
    const row = rowEl({
      kind: "wait", cmd, text: pendingText(cmd, extra),
      time: clock(), device: state.deviceId, sentAt: Date.now(),
    });
    logHost.prepend(row);
    const sentAt = Number(row.dataset.sent);
    try {
      const { rid } = await sendCommand(state.deviceId, cmd, extra);
      row.dataset.rid = String(rid);
      row.querySelector(".ack-txt").title = `${pendingText(cmd, extra)} (rid ${rid})`;
      pending.set(rid, { row, cmd, sentAt, long: false });
      setTimeout(() => {
        const e = pending.get(rid);
        if (e && e.row === row && !e.long) {
          pending.delete(rid);
          setRow(row, "timeout", { text: "Pas d'acquittement (30 s)" });
          setDur(row, 30000);
        }
      }, 30000);
      syncConsoleButtons();
      toast({ title: "Commande envoyée", sub: `${CMD_LABEL[cmd] || cmd} · ${state.deviceId}`, kind: "ok", ttl: 2200 });
      return rid;
    } catch (e) {
      setRow(row, "bad", { text: e.message });
      setDur(row, Date.now() - sentAt);
      toast({ title: "Commande refusée", sub: e.message, kind: "bad" });
      return null;
    }
  }

  /* --------------------------- configuration --------------------------- */
  function setBle(ms) {
    const v = Number(ms);
    if (![...bleSel.options].some((o) => Number(o.value) === v)) {
      bleSel.insertAdjacentHTML("beforeend", `<option value="${v}">${v / 1000} s</option>`);
    }
    bleSel.value = String(v);
  }

  // Réglages actuellement affichés (intervalle vide = inchangé).
  function readCfg() {
    const s = iv.value.trim();
    return {
      ...(s === "" ? {} : { s: Number(s) }),
      wifi_passes: Number(passes.value),
      ble_ms: Number(bleSel.value),
      passive_only: passive.checked,
    };
  }

  // Préset correspondant exactement au formulaire (aucun si personnalisé).
  function syncPresets() {
    const s = iv.value.trim();
    const cur = {
      interval: s === "" ? null : Number(s),
      wifi_passes: Number(passes.value),
      ble_ms: Number(bleSel.value),
      passive_only: passive.checked,
    };
    for (const b of root.querySelectorAll("[data-preset]")) {
      const p = PRESETS[b.dataset.preset];
      const on = p.interval === cur.interval && p.wifi_passes === cur.wifi_passes
        && p.ble_ms === cur.ble_ms && p.passive_only === cur.passive_only;
      b.classList.toggle("active", on);
      b.setAttribute("aria-checked", String(on));
    }
  }

  // Recopie l'état connu du module (champ « config » d'app_status_json) dans le formulaire.
  function fillCfg(st) {
    if (!st) return;
    if (st.interval != null && iv.value === "") iv.value = String(st.interval);
    if (st.wifi_passes != null) passes.value = String(st.wifi_passes);
    if (st.ble_ms != null) setBle(st.ble_ms);
    if (st.passive_only != null) passive.checked = !!st.passive_only;
    syncPresets();
  }

  fillCfg((state.summary?.devices || []).find((d) => d.id === state.deviceId)?.state);
  const cfgState = (id) => (state.summary?.devices || []).find((d) => d.id === id)?.state;

  // Tant que l'utilisateur n'a rien modifié, le formulaire suit l'état connu du module.
  root.querySelectorAll("#cm-interval, #cm-passes, #cm-ble, #cm-passive")
    .forEach((el) => el.addEventListener("change", () => { cfgTouched = true; syncPresets(); }));
  syncPresets();

  /* ---------------------------- détection WPS ---------------------------- */
  // Libellés du relevé WPS (WSC 1.0) : l'ESP publie les valeurs brutes de l'IE 221, la vue les
  // rend lisibles. Tout texte dynamique passe par esc().
  const WPS_STATE = { 0x01: "non configuré", 0x02: "configuré" };
  const WPS_DP_ID = {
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

  function wpsMethods(mask) {
    const m = Number(mask) || 0;
    if (!m) return "—";
    const out = [];
    for (const [bit, label] of WPS_METHOD_BITS) if (m & bit) out.push(label);
    for (const [bits, label] of WPS_METHOD_COMBOS) if ((m & bits) === bits) out.push(label);
    return out.join(" · ") || `0x${m.toString(16).padStart(4, "0")}`;
  }

  // Version WPS : 0x10 -> « 1.0 ».
  function wpsVersion(v) {
    const n = Number(v) || 0;
    return n ? `${Math.floor(n / 16)}.${n % 16}` : "—";
  }

  function wpsDpId(id) {
    const n = Number(id) || 0;
    return WPS_DP_ID[n] || `0x${n.toString(16).padStart(4, "0")}`;
  }

  // Relevé WPS : tableau borné, une ligne par AP, tout texte échappé.
  function renderWpsPanel(p) {
    const host = root.querySelector("#cm-wps-result");
    if (!host) return;
    host.hidden = false;
    if (p.ok === false) {
      host.innerHTML = `<p class="wps-empty bad">Scan WPS refusé : ${esc(p.err || "erreur inconnue")}</p>`;
      return;
    }
    const aps = Array.isArray(p.aps) ? p.aps : [];
    const head = `<div class="wps-result-head">
      <span class="mono">${esc(p.bssid || "?")}</span>
      <span>canal ${esc(String(p.ch ?? "?"))}</span>
      <span>${esc(String(p.dur ?? "?"))} s</span>
      <span>${aps.length} AP WPS</span>
    </div>`;
    if (!aps.length) {
      host.innerHTML = `${head}<p class="wps-empty">Aucun AP n'annonce WPS sur ce canal pendant la fenêtre d'écoute.</p>`;
      return;
    }
    const rows = aps.map((ap) => {
      const state = ap.locked
        ? "<span class=\"badge bad\">verrouillé</span>"
        : `<span class="badge ok">${esc(WPS_STATE[ap.state] || `état ${ap.state ?? "?"}`)}</span>`;
      const device = [ap.manufacturer, ap.model, ap.device_name]
        .filter(Boolean).map(esc).join("<br>");
      return `<tr>
        <td class="mono">${esc(ap.bssid || "?")}</td>
        <td class="wrap">${esc(ap.ssid || "(masqué)")}</td>
        <td class="num">${esc(String(ap.ch ?? "?"))}</td>
        <td class="num">${esc(ap.rssi != null ? `${ap.rssi} dBm` : "?")}</td>
        <td>${state}${ap.selected_registrar ? " <span class=\"badge acc\">registrar</span>" : ""}</td>
        <td class="mono">${esc(wpsVersion(ap.version))}</td>
        <td>${esc(wpsMethods(ap.config_methods))}<span class="wps-sub">${esc(wpsDpId(ap.dp_id))}</span></td>
        <td class="wrap">${device || "—"}</td>
      </tr>`;
    }).join("");
    host.innerHTML = `${head}
      <div class="table-wrap">
        <table class="data wps-table">
          <thead><tr><th>BSSID</th><th>SSID</th><th class="num">Canal</th><th class="num">RSSI</th>
            <th>État</th><th>Version</th><th>Méthodes · DP ID</th><th>Appareil</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>`;
  }

  /* ---------------------------- sélecteurs ---------------------------- */
  const recentByMac = (mac) => {
    const m = String(mac || "").toLowerCase();
    return m ? recent.find((n) => String(n.mac || "").toLowerCase() === m) : null;
  };

  // Une cible absente des réseaux récents n'a pas d'AuthMode connu : indéterminé, jamais bloqué.
  function captureTargetState() {
    const bssid = root.querySelector("#cm-cap-bssid").value.trim();
    const ssid = root.querySelector("#cm-cap-ssid").value.trim();
    const known = recentByMac(bssid);
    return { bssid, ssid, known: !!known, compat: wpa2CaptureSupport(known ? known.auth : "") };
  }

  function captureCompatText({ bssid, ssid, known, compat }) {
    if (!bssid && !ssid) return "Choisissez un réseau récent ou saisissez une cible manuelle.";
    if (compat.status === "incompatible") {
      return `Captures PMKID et Handshake indisponibles : ${compat.reason}.`;
    }
    if (compat.transition) {
      return "Cible compatible en mode transition WPA2/WPA3 : la station doit négocier WPA2-PSK.";
    }
    if (compat.status === "compatible") {
      return "Cible compatible WPA2-PSK : captures PMKID et Handshake disponibles.";
    }
    return known
      ? "AuthMode du réseau indéterminé : compatibilité WPA2-PSK à confirmer."
      : "Cible manuelle : compatibilité WPA2-PSK à confirmer (AuthMode inconnu).";
  }

  function syncCaptureTarget() {
    if (capCompatEl) capCompatEl.textContent = captureCompatText(captureTargetState());
    syncCaptureButtons();
  }

  function fillSelect(id, entries, placeholder) {
    const sel = document.getElementById(id);
    if (!sel) return;
    const cur = sel.value;
    sel.innerHTML = `<option value="">${esc(placeholder)}</option>`
      + entries.map(([v, label]) => `<option value="${esc(v)}">${esc(label)}</option>`).join("");
    if ([...sel.options].some((o) => o.value === cur)) sel.value = cur;
  }

  async function loadRecent() {
    try {
      const nets = await getNetworks({ type: "WIFI", limit: 200, sort: "last" });
      const seenMac = new Set();
      recent = nets.filter((n) => (seenMac.has(n.mac) ? false : (seenMac.add(n.mac), true)));
      const ssids = [...new Set(recent.map((n) => n.ssid).filter(Boolean))].slice(0, 80);
      fillSelect("cm-evil-pick", ssids.map((v) => [v, v]), "— SSID récents —");
      fillSelect("cm-ssid-pick", ssids.map((v) => [v, v]), "— SSID récents —");
      fillSelect("cm-bssid-pick",
        recent.filter((n) => n.channel)
          .map((n) => [n.mac, `${n.ssid || "(sans nom)"} — ${n.mac} (canal ${n.channel})`]),
        "— réseaux récents —");
      fillSelect("cm-cap-pick",
        recent.filter((n) => n.ssid && n.channel)
          .map((n) => ({ n, c: wpa2CaptureSupport(n.auth) }))
          .filter(({ c }) => c.status !== "incompatible")
          .map(({ n, c }) => [n.mac,
            `${n.ssid} — ${n.mac} (canal ${n.channel})`
              + (c.transition ? " · transition WPA2/WPA3"
                : c.status === "unknown" ? " · compatibilité à confirmer" : "")]),
        "— réseaux Wi-Fi récents —");
      fillSelect("cm-wps-pick",
        recent.filter((n) => n.ssid && n.channel)
          .map((n) => [n.mac, `${n.ssid} — ${n.mac} (canal ${n.channel})`]),
        "— réseaux Wi-Fi récents —");
      syncCaptureTarget();
    } catch { /* serveur indisponible */ }
  }

  root.querySelector("#cm-evil-pick").addEventListener("change", (e) => {
    if (e.target.value) root.querySelector("#cm-evil").value = e.target.value;
  });
  root.querySelector("#cm-ssid-pick").addEventListener("change", (e) => {
    if (e.target.value) root.querySelector("#cm-ssid").value = e.target.value;
  });
  root.querySelector("#cm-bssid-pick").addEventListener("change", (e) => {
    const n = recent.find((x) => x.mac === e.target.value);
    if (n) {
      root.querySelector("#cm-bssid").value = n.mac;
      if (n.channel) root.querySelector("#cm-ch").value = n.channel;
    }
  });
  root.querySelector("#cm-cap-pick").addEventListener("change", (e) => {
    const n = recent.find((x) => x.mac === e.target.value);
    if (!n) return;
    root.querySelector("#cm-cap-bssid").value = n.mac;
    root.querySelector("#cm-cap-ssid").value = n.ssid || "";
    if (n.channel) root.querySelector("#cm-cap-ch").value = n.channel;
    syncCaptureTarget();
  });
  root.querySelector("#cm-wps-pick").addEventListener("change", (e) => {
    const n = recent.find((x) => x.mac === e.target.value);
    if (!n) return;
    root.querySelector("#cm-wps-bssid").value = n.mac;
    if (n.channel) root.querySelector("#cm-wps-ch").value = n.channel;
  });

  for (const sel of ["#cm-cap-bssid", "#cm-cap-ssid", "#cm-cap-ch"]) {
    root.querySelector(sel).addEventListener("input", syncCaptureTarget);
  }

  /* ----------------------------- actions ----------------------------- */
  // Retour immédiat : le bouton passe en « Envoi… » (désactivé) le temps de la requête.
  async function runCmd(btn, cmd, extra = {}) {
    const restore = setBusy(btn, "Envoi…");
    try {
      return await send(cmd, extra);
    } finally {
      restore();
    }
  }

  root.querySelectorAll("[data-cmd]").forEach((b) => b.addEventListener("click", () => {
    const cmd = b.dataset.cmd;
    if (cmd === "config") return runCmd(b, cmd, readCfg());
    if (cmd === "interval") {
      const v = iv.value.trim();
      if (v === "") return toast({ title: "Intervalle manquant", kind: "warn" });
      return runCmd(b, cmd, { s: Number(v) });
    }
    if (cmd === "sta") {
      const ssid = root.querySelector("#cm-ssid").value.trim();
      const pass = root.querySelector("#cm-pass").value;
      if (!ssid) return toast({ title: "SSID manquant", kind: "warn" });
      return runSta(b, ssid, pass);
    }
    return runCmd(b, cmd);
  }));

  // Présets : remplissent le formulaire puis appliquent (une seule commande « config »).
  root.querySelectorAll("[data-preset]").forEach((b) => b.addEventListener("click", () => {
    const p = PRESETS[b.dataset.preset];
    if (!p) return;
    iv.value = String(p.interval);
    passes.value = String(p.wifi_passes);
    setBle(p.ble_ms);
    passive.checked = p.passive_only;
    cfgTouched = true;
    syncPresets();
    runCmd(b, "config", { s: p.interval, wifi_passes: p.wifi_passes, ble_ms: p.ble_ms, passive_only: p.passive_only });
  }));

  const evilBtn = root.querySelector("#cm-evil-run");
  const deauthBtn = root.querySelector("#cm-deauth-run");
  const pmkidBtn = root.querySelector("#cm-pmkid-run");
  const hsBtn = root.querySelector("#cm-hs-run");
  const wpsBtn = root.querySelector("#cm-wps-run");
  const capCompatEl = root.querySelector("#cm-cap-compat");

  // Connexion STA : association longue, donc suivi en console immédiat.
  async function runSta(btn, ssid, pass) {
    const restore = setBusy(btn, "Connexion…");
    const ctl = openJobConsole({
      job: "sta",
      title: `Connexion STA — ${ssid}`,
      subtitle: "Association au réseau cible",
      device: state.deviceId,
      steps: ["Envoi au module", "Association sur l'ESP", "Résultat"],
      fields: [
        ["SSID", ssid],
        ["Sécurité", pass ? "clé fournie" : "réseau ouvert"],
        ["Module", state.deviceId],
      ],
      maxMs: 90000,
    });
    try {
      const rid = await send("sta", { ssid, pass });
      ctl.bindRid(rid);
      if (rid == null) ctl.finish("bad", "Échec");
    } finally {
      restore();
    }
  }

  // Inventaire LAN : connexion STA puis audit du réseau local, suivi en console immédiat.
  async function runLan(btn, ssid, pass, dur) {
    const restore = setBusy(btn, "Audit…");
    const ctl = openJobConsole({
      job: "lan",
      title: `Inventaire LAN — ${ssid}`,
      subtitle: "Découverte ARP + sondage TCP · résumé JSON seulement",
      device: state.deviceId,
      steps: ["Envoi au module", "Bail DHCP sur l'ESP", "Hôtes et ports", "Résultat"],
      fields: [
        ["SSID", ssid],
        ["Sécurité", pass ? "clé fournie" : "réseau ouvert"],
        ["Durée audit", `${dur} s`],
        ["Module", state.deviceId],
      ],
      maxMs: (dur + 90) * 1000,
    });
    try {
      const rid = await send("lan", { ssid, pass, dur });
      ctl.bindRid(rid);
      if (rid == null) ctl.finish("bad", "Échec");
    } finally {
      restore();
    }
  }

  root.querySelector("#cm-lan-run").addEventListener("click", () => {
    const btn = root.querySelector("#cm-lan-run");
    const ssid = root.querySelector("#cm-ssid").value.trim();
    const pass = root.querySelector("#cm-pass").value;
    const dur = Number(root.querySelector("#cm-lan-dur").value);
    if (!ssid) return toast({ title: "SSID manquant", kind: "warn" });
    return runLan(btn, ssid, pass, dur);
  });

  // Captures WPA2 : deux boutons indépendants, chacun avec son format de hash.
  const CAP_BUTTONS = [
    { job: "pmkid", btn: pmkidBtn, idle: "Capturer PMKID",
      hint: "Capturer un PMKID seul (hash WPA*01*)" },
    { job: "handshake", btn: hsBtn, idle: "Capturer Handshake",
      hint: "Capturer un handshake WPA2 M1+M2 seul (hash WPA*02*)" },
  ];

  // Un travail de capture en cours se rouvre au clic ; sinon le bouton rappelle son action.
  // Une cible explicitement incompatible neutralise les deux boutons (le suivi reste joignable).
  function syncCaptureButtons() {
    const st = jobConsoleState();
    const { compat } = captureTargetState();
    const blocked = compat.status === "incompatible";
    for (const { job, btn, idle, hint } of CAP_BUTTONS) {
      if (btn.classList.contains("is-busy")) continue;
      const label = btn.querySelector(".cap-txt");
      if (!label) continue;
      const running = st.exists && !st.ended && st.job === job;
      label.textContent = running ? "Ouvrir le suivi" : idle;
      btn.disabled = !running && blocked;
      btn.title = running ? `${st.title} — en cours`
        : blocked ? `Capture impossible : ${compat.reason}`
        : compat.transition ? `${hint} · mode transition WPA2/WPA3 : négociation WPA2-PSK requise`
        : compat.status === "unknown" ? `${hint} · compatibilité WPA2-PSK à confirmer`
        : hint;
    }
  }

  function syncLabButtons() {
    const st = jobConsoleState();
    if (!evilBtn.classList.contains("is-busy")) {
      if (st.exists && !st.ended && st.job === "evil") {
        evilBtn.textContent = "Ouvrir le suivi";
        evilBtn.classList.remove("danger");
        evilBtn.classList.add("primary");
        evilBtn.title = `${st.title} — en cours`;
      } else {
        evilBtn.textContent = "Lancer l'Evil Twin";
        evilBtn.classList.add("danger");
        evilBtn.classList.remove("primary");
        evilBtn.title = "Lancer l'Evil Twin";
      }
    }
    // Le travail est fini : solder la ligne du journal même si l'ack a été manqué par le flux.
    if (st.exists && st.ended) {
      for (const [rid, e] of pending) {
        if (e.cmd === st.job) {
          setRow(e.row, st.state === "ok" ? "ok" : "bad", { text: "Travail terminé" });
          setDur(e.row, elapsed(e));
          pending.delete(rid);
          break;
        }
      }
    }
    syncCaptureButtons();
    if (wpsBtn && !wpsBtn.classList.contains("is-busy")) {
      const wpsRun = st.exists && !st.ended && st.job === "wps";
      wpsBtn.textContent = wpsRun ? "Ouvrir le suivi" : "Scanner WPS";
      wpsBtn.title = wpsRun ? `${st.title} — en cours`
        : "Écouter les beacons du canal et relever les paramètres WPS (aucune émission)";
    }
    syncConsoleButtons();
  }

  evilBtn.addEventListener("click", async () => {
    const st = jobConsoleState();
    if (st.exists && !st.ended && st.job === "evil") {  // suivi Evil Twin en cours : on l'ouvre, pas de relance
      reopenJobConsole();
      return;
    }
    const ssid = root.querySelector("#cm-evil").value.trim();
    const dur = Number(root.querySelector("#cm-evil-dur").value);
    if (!ssid) return toast({ title: "SSID cible manquant", kind: "warn" });
    const restore = setBusy(evilBtn, "Envoi…");
    const ctl = openJobConsole({
      job: "evil",
      title: `Portail — ${ssid}`,
      subtitle: "Portail captif (DNS 192.168.4.1)",
      device: state.deviceId,
      steps: ["Envoi au module", "Portail actif sur l'ESP", "Résultat"],
      fields: [
        ["SSID", ssid],
        ["Durée", `${dur} s`],
        ["Module", state.deviceId],
      ],
      maxMs: (dur + 120) * 1000,
    });
    try {
      const rid = await send("evil", { ssid, dur });
      ctl.bindRid(rid);
      if (rid == null) ctl.finish("bad", "Échec");
    } finally {
      restore();
      syncLabButtons();
    }
  });

  // Deauth : le premier clic arme le bouton, le second confirme (pas de popup navigateur).
  deauthBtn.addEventListener("click", () => {
    const bssid = root.querySelector("#cm-bssid").value.trim();
    const ch = Number(root.querySelector("#cm-ch").value);
    const dur = Number(root.querySelector("#cm-deauth-dur").value);
    const sta = root.querySelector("#cm-sta").value.trim();
    if (!/^([0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}$/.test(bssid)) return toast({ title: "BSSID invalide", kind: "warn" });
    if (!ch || ch < 1 || ch > 196) return toast({ title: "Canal requis (1–196)", kind: "warn" });
    if (sta && !/^([0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}$/.test(sta)) return toast({ title: "MAC client invalide", kind: "warn" });
    armButton(deauthBtn, {
      label: "Confirmer le Deauth",
      onConfirm: () => runDeauth({ bssid, ch, dur, sta }),
    });
  });

  async function runDeauth({ bssid, ch, dur, sta }) {
    const extra = { bssid, ch, dur };
    if (sta) extra.sta = sta;
    const restore = setBusy(deauthBtn, "Envoi…");
    const ctl = openJobConsole({
      job: "deauth",
      title: `Deauth — ${bssid}`,
      subtitle: "Désauthentification 802.11",
      device: state.deviceId,
      steps: ["Envoi au module", "Rafales sur l'ESP", "Résultat"],
      fields: [
        ["BSSID", bssid], ["Canal", String(ch)], ["Durée", `${dur} s`],
        ["Client", sta || "diffusion"], ["Module", state.deviceId],
      ],
      maxMs: (dur + 40) * 1000,
    });
    try {
      const rid = await send("deauth", extra);
      ctl.bindRid(rid);
      if (rid == null) ctl.finish("bad", "Échec");
    } finally {
      restore();
      disarmButton(deauthBtn);
    }
  }

  /* ---------------- captures WPA2 : PMKID et Handshake ---------------- */
  // Cible commune aux deux travaux ; le format du hash dépend du bouton choisi.
  function readCaptureTarget() {
    const bssid = root.querySelector("#cm-cap-bssid").value.trim();
    const ssid = root.querySelector("#cm-cap-ssid").value.trim();
    const ch = Number(root.querySelector("#cm-cap-ch").value);
    if (!/^([0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}$/.test(bssid)) {
      toast({ title: "BSSID invalide", kind: "warn" });
      return null;
    }
    if (!ssid) {
      toast({ title: "SSID requis", sub: "La capture exige un SSID en clair.", kind: "warn" });
      return null;
    }
    if (ssid.length > 32) {
      toast({ title: "SSID trop long", sub: "32 caractères maximum.", kind: "warn" });
      return null;
    }
    if (!ch || ch < 1 || ch > 196) {
      toast({ title: "Canal requis (1–196)", kind: "warn" });
      return null;
    }
    const known = recentByMac(bssid);
    return { bssid, ssid, ch, compat: wpa2CaptureSupport(known ? known.auth : "") };
  }

  // Envoie uniquement la commande du bouton cliqué : ni « capture », ni bascule vers l'autre type.
  async function runCapture(btn, job) {
    const st = jobConsoleState();
    if (st.exists && !st.ended) {
      if (st.job === job) { reopenJobConsole(); return; }        // même travail : on rouvre
      if (st.job === "pmkid" || st.job === "handshake") {        // l'autre capture garde sa console
        toast({
          title: `Suivi ${st.label} en cours`,
          sub: "Attendez la fin ou arrêtez ce travail avant de lancer l'autre capture.",
          kind: "warn",
        });
        reopenJobConsole();
        return;
      }
    }
    if (!state.deviceId) return toast({ title: "Aucun module", sub: "Sélectionnez un module.", kind: "warn" });
    const target = readCaptureTarget();
    if (!target) return;
    if (target.compat.status === "incompatible") {
      syncCaptureTarget();
      return toast({
        title: "Cible incompatible",
        sub: `Captures WPA2-PSK indisponibles : ${target.compat.reason}.`,
        kind: "warn",
      });
    }
    const pmkid = job === "pmkid";
    const dur = Number(root.querySelector(pmkid ? "#cm-pmkid-dur" : "#cm-hs-dur").value);
    const restore = setBusy(btn, "Envoi…");
    const ctl = openJobConsole({
      job,
      title: `${pmkid ? "PMKID" : "Handshake WPA2"} — ${target.ssid}`,
      subtitle: pmkid ? "Hash WPA*01* · PMKID" : "Hash WPA*02* · paire M1+M2",
      device: state.deviceId,
      steps: [
        "Envoi au module",
        pmkid ? "Écoute PMKID · WPA*01*" : "Écoute handshake · WPA*02*",
        "Résultat",
      ],
      fields: [
        ["BSSID", target.bssid], ["SSID", target.ssid], ["Canal", String(target.ch)],
        ["Format", pmkid ? "WPA*01* (PMKID)" : "WPA*02* (M1+M2)"],
        ["Durée", `${dur} s`], ["Module", state.deviceId],
      ],
      maxMs: (dur + 60) * 1000,
    });
    try {
      const rid = await send(job, { bssid: target.bssid, ssid: target.ssid, ch: target.ch, dur });
      ctl.bindRid(rid);
      if (rid == null) ctl.finish("bad", "Échec");
      else {
        toast({
          title: pmkid ? "Capture PMKID lancée" : "Capture Handshake lancée",
          sub: `${target.ssid} · canal ${target.ch} · ${dur} s`,
          kind: "ok", ttl: 3000,
        });
      }
    } finally {
      restore();
      syncLabButtons();
    }
  }

  pmkidBtn.addEventListener("click", () => runCapture(pmkidBtn, "pmkid"));
  hsBtn.addEventListener("click", () => runCapture(hsBtn, "handshake"));

  /* ---------------------- détection passive WPS ---------------------- */
  // Écoute seule : aucune trame n'est émise, aucune association n'est tentée. Le relevé est
  // publié avec cmd:"wps" et rendu dans le tableau de la carte et dans la console du travail.
  async function runWps() {
    const bssid = root.querySelector("#cm-wps-bssid").value.trim();
    const ch = Number(root.querySelector("#cm-wps-ch").value);
    const dur = Number(root.querySelector("#cm-wps-dur").value);
    if (!/^([0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}$/.test(bssid)) {
      return toast({ title: "BSSID invalide", kind: "warn" });
    }
    if (!ch || ch < 1 || ch > 196) {
      return toast({ title: "Canal requis (1–196)", kind: "warn" });
    }
    const st = jobConsoleState();
    if (st.exists && !st.ended && st.job === "wps") { reopenJobConsole(); return; }
    if (!state.deviceId) {
      return toast({ title: "Aucun module", sub: "Sélectionnez un module.", kind: "warn" });
    }
    const wpsHost = root.querySelector("#cm-wps-result");
    if (wpsHost) { wpsHost.hidden = true; wpsHost.innerHTML = ""; }   // ancien relevé effacé
    const restore = setBusy(wpsBtn, "Envoi…");
    const ctl = openJobConsole({
      job: "wps",
      title: `Scan WPS — ${bssid}`,
      subtitle: "Beacons et réponses de sonde · aucune émission",
      device: state.deviceId,
      steps: ["Envoi au module", "Écoute passive du canal", "Paramètres WPS", "Résultat"],
      fields: [
        ["BSSID", bssid], ["Canal", String(ch)], ["Durée", `${dur} s`],
        ["Mode", "passif (aucune trame émise)"], ["Module", state.deviceId],
      ],
      maxMs: (dur + 45) * 1000,
    });
    ctl.onPayload((p, { log, setState, setResult, stepAdvance }) => {
      if (p.cmd !== "wps" || p.state === "pending") return false;
      if (p.ok === false) {
        stepAdvance(1, "bad");
        log(`Scan WPS refusé : ${p.err || "erreur inconnue"}`, "bad");
        setResult("bad", `Scan WPS impossible (${p.err || "erreur"})`);
        setState("bad", "Échec");
        return true;
      }
      stepAdvance(1, "ok");
      const aps = Array.isArray(p.aps) ? p.aps : [];
      log(`Canal ${p.ch ?? "?"} · ${p.dur ?? "?"} s · ${aps.length} AP WPS`, aps.length ? "ok" : "warn");
      for (const ap of aps) {
        const lock = ap.locked ? "verrouillé" : (WPS_STATE[ap.state] || `état ${ap.state ?? "?"}`);
        log(`${ap.bssid ?? "?"} · ${ap.ssid || "(masqué)"} · canal ${ap.ch ?? "?"} · ${ap.rssi ?? "?"} dBm`
          + ` · WPS ${wpsVersion(ap.version)} ${lock} · DP ID ${wpsDpId(ap.dp_id)}`
          + ` · ${wpsMethods(ap.config_methods)}`, ap.locked ? "warn" : "");
      }
      stepAdvance(2, aps.length ? "ok" : "bad");
      setResult(aps.length ? "ok" : "bad", aps.length
        ? `${aps.length} AP WPS relevé(s) sur le canal ${p.ch ?? "?"}`
        : "Aucun AP WPS sur le canal pendant la fenêtre");
      setState(aps.length ? "ok" : "bad", aps.length ? "Relevé terminé" : "Sans résultat");
      return true;
    });
    try {
      const rid = await send("wps", { bssid, ch, dur });
      ctl.bindRid(rid);
      if (rid == null) ctl.finish("bad", "Échec");
    } finally {
      restore();
      syncLabButtons();
    }
  }

  if (wpsBtn) wpsBtn.addEventListener("click", runWps);

  /* ------------------------------ purge ------------------------------ */
  function renderCounts() {
    const c = state.summary?.counts;
    document.getElementById("cm-counts").textContent = c
      ? `${num(c.wifi)} Wi-Fi · ${num(c.ble)} BLE · ${num(c.sessions)} sessions · ${num(c.obs)} observations`
      : "—";
  }

  const confirmInput = document.getElementById("cm-confirm");
  const clearBtn = document.getElementById("cm-clear");
  confirmInput.addEventListener("input", () => {
    clearBtn.disabled = confirmInput.value.trim().toUpperCase() !== "EFFACER";
  });
  clearBtn.addEventListener("click", async () => {
    const scope = document.getElementById("cm-scope").value;
    if (confirmInput.value.trim().toUpperCase() !== "EFFACER") return;
    clearBtn.disabled = true;
    clearBtn.textContent = "Purge…";
    try {
      const res = await clearData(scope, "EFFACER");
      const total = Object.values(res.deleted || {}).reduce((a, b) => a + b, 0);
      toast({ title: "Données purgées", sub: `${num(total)} ligne(s) supprimée(s)`, kind: "ok" });
      lastN = 0; seen.clear();
      if (scope !== "captures") loadHistory();
      confirmInput.value = "";
      ctx.refresh?.();
    } catch (e) {
      toast({ title: "Purge refusée", sub: e.message, kind: "bad" });
    } finally {
      clearBtn.textContent = "Purger";
      clearBtn.disabled = confirmInput.value.trim().toUpperCase() !== "EFFACER";
    }
  });

  /* ---------------------------- historique ---------------------------- */
  async function loadHistory() {
    try {
      const acks = await getAcks(0);
      const list = acks.slice(0, 60).reverse();
      logHost.innerHTML = "";
      for (const a of list) {
        seen.add(a.n);
        lastN = Math.max(lastN, a.n);
        const p = a.payload || {};
        const ok = ackOk(p);
        logHost.prepend(rowEl({
          kind: ok ? "ok" : "bad", cmd: p.cmd, text: ackSummary(p),
          time: clock(a.received_at), device: a.device, rid: a.rid,
        }));
      }
      document.getElementById("cm-count").textContent = `${acks.length} réponses`;
      // Les lignes « en attente » dont le DOM a été remplacé ne sont plus suivies.
      for (const [rid, e] of pending) if (!e.row.isConnected) pending.delete(rid);
      syncConsoleButtons();
    } catch { /* serveur indisponible */ }
  }

  const offAck = on("ack", renderAck);
  const offSum = on("summary", renderCounts);
  const offSumCfg = on("summary", () => { if (!cfgTouched) fillCfg(cfgState(state.deviceId)); });
  const offJob = on("jobconsole", syncLabButtons);
  const reloadRecent = debounce(loadRecent, 600);
  const offNet = on("net", reloadRecent);
  const offSess = on("session", reloadRecent);
  loadRecent();
  syncLabButtons();
  renderCounts();
  loadHistory();

  // Durée courante des lignes encore en attente.
  const tick = setInterval(() => {
    for (const e of pending.values()) setDur(e.row, elapsed(e));
  }, 1000);

  const poll = setInterval(async () => {
    if (state.stream === "open") return;
    try {
      const acks = await getAcks(lastN);
      for (const a of acks.slice().reverse()) renderAck(a);
    } catch { /* ignore */ }
  }, 6000);

  return {
    destroy() {
      offAck(); offSum(); offSumCfg(); offJob(); offNet(); offSess();
      clearInterval(poll); clearInterval(tick);
    },
    refresh: loadHistory,
  };
}
