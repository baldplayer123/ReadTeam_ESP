// Onglet WPS : relevé passif dédié aux paramètres WPS des AP (WSC 1.0, IE 221).
import { emptyState, esc, setBusy } from "../../../ui/dom.js";
import { toast } from "../../../ui/toast.js";
import { WPS_STATE, wpsDpId, wpsMethods, wpsVersion } from "../shared.js";

export const meta = {
  id: "wps",
  label: "WPS",
  order: 50,
  hint: "Relevés WPS passifs et équipements compatibles",
};

const BSSID_RE = /^([0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}$/;

const rssiOf = (ap) => {
  if (ap?.rssi == null) return Number.NEGATIVE_INFINITY;
  const n = Number(ap.rssi);
  return Number.isFinite(n) ? n : Number.NEGATIVE_INFINITY;
};

const hex16 = (v) => `0x${(Number(v) || 0).toString(16).padStart(4, "0")}`;
const methodHex = (v) => {
  if (v == null) return "—";
  return Number.isFinite(Number(v)) ? hex16(v) : String(v);
};
const dpLabel = (id) => {
  if (id == null) return "—";
  return Number.isFinite(Number(id)) ? wpsDpId(id) : String(id);
};
const methodLabels = (v) => {
  const labels = wpsMethods(v);
  return labels === methodHex(v) ? "—" : labels;
};

// Tri du relevé : meilleur signal d'abord, puis BSSID pour un ordre stable.
function sortWps(aps) {
  return aps.slice().sort((a, b) => {
    const ar = rssiOf(a);
    const br = rssiOf(b);
    if (ar !== br) return br - ar;
    return String(a?.bssid ?? "").localeCompare(String(b?.bssid ?? ""));
  });
}

// État WSC traduit ; une valeur absente ou inconnue reste affichée telle quelle, sans invention.
function stateBadge(ap) {
  const raw = ap?.state;
  if (raw == null) return `<span class="muted">—</span>`;
  const n = Number(raw);
  if (!Number.isFinite(n)) return `<span class="badge">${esc(String(raw))}</span>`;
  const label = WPS_STATE[n];
  if (!label) return `<span class="badge">${esc(hex16(n))}</span>`;
  return `<span class="badge ${n === 0x02 ? "ok" : "warn"}">${esc(label)}</span>`;
}

export function mount(root, ctx) {
  let live = true;
  let scanning = false;
  root.innerHTML = `
    <div class="section-head">
      <span class="section-title">WPS</span>
      <span class="spacer"></span>
      <span class="muted small">Écoute passive · IE 221 · aucune émission</span>
    </div>
    <div class="card">
      <div class="card-head">
        <h2>Relevé WPS</h2>
        <span class="spacer"></span>
        <span class="muted small mono">WPS 1.0</span>
      </div>
      <div class="card-body stack">
        <div class="row" id="wps-device" hidden>
          <span class="badge warn">Aucun module</span>
          <span class="muted small">Sélectionnez un module dans la barre latérale pour lancer un relevé WPS.</span>
        </div>
        <div class="cfg-grid">
          <div class="cfg-field wide">
            <label class="cfg-k" for="wps-pick">Réseau récent</label>
            <select id="wps-pick" title="Réseaux Wi-Fi vus récemment, SSID visible et canal connu"></select>
            <span class="cfg-h">remplit le BSSID et le canal, la saisie manuelle reste libre</span>
          </div>
          <div class="cfg-field">
            <label class="cfg-k" for="wps-bssid">BSSID</label>
            <input id="wps-bssid" class="mono" placeholder="aa:bb:cc:dd:ee:ff">
            <span class="cfg-h">point d'accès visé</span>
          </div>
          <div class="cfg-field">
            <label class="cfg-k" for="wps-ch">Canal</label>
            <input id="wps-ch" type="number" min="1" max="196" placeholder="1–196">
            <span class="cfg-h">canal écouté</span>
          </div>
          <div class="cfg-field">
            <label class="cfg-k" for="wps-dur">Durée d'écoute</label>
            <select id="wps-dur" title="Fenêtre d'écoute passive">
              <option value="10">10 s</option>
              <option value="20" selected>20 s</option>
              <option value="30">30 s</option>
            </select>
            <span class="cfg-h">aucune émission</span>
          </div>
        </div>
        <div class="row">
          <button class="btn primary" id="wps-run" title="Écouter les beacons du canal et relever les paramètres WPS (aucune émission)">Scanner WPS</button>
          <span class="spacer"></span>
          <span class="muted small">passif · sans association</span>
        </div>
        <p class="note">Écoute passive des beacons et réponses de sonde du canal : l'IE 221 (WPS 1.0) donne la version, l'état, le Selected Registrar, le Device Password ID, les Config Methods, le fabricant, le modèle, le nom d'appareil et le verrouillage AP Setup Locked. Le scan est suspendu, aucune trame n'est émise et aucune association n'est tentée.</p>
      </div>
    </div>
    <div class="card">
      <div class="card-head">
        <h2>Paramètres relevés</h2>
        <span class="spacer"></span>
        <span class="muted small">IE 221 · WSC 1.0</span>
      </div>
      <div class="card-body stack" id="wps-result" role="status" aria-live="polite"></div>
    </div>`;

  const pick = root.querySelector("#wps-pick");
  const bssidEl = root.querySelector("#wps-bssid");
  const chEl = root.querySelector("#wps-ch");
  const durEl = root.querySelector("#wps-dur");
  const runBtn = root.querySelector("#wps-run");
  const deviceRow = root.querySelector("#wps-device");
  const host = root.querySelector("#wps-result");

  /* ---------------------------- sélecteurs ---------------------------- */
  function fillSelect(sel, entries, placeholder) {
    const cur = sel.value;
    sel.innerHTML = `<option value="">${esc(placeholder)}</option>`
      + entries.map(([v, label]) => `<option value="${esc(v)}">${esc(label)}</option>`).join("");
    if ([...sel.options].some((o) => o.value === cur)) sel.value = cur;
  }

  // Pré-remplit depuis les réseaux récents tant que la saisie reste vide ; ne touche jamais
  // à un BSSID ou un canal déjà saisis à la main.
  function fillRecent() {
    const recent = ctx.recent.list;
    const known = recent.filter((n) => n.mac && n.channel);
    fillSelect(pick,
      known.map((n) => [n.mac, `${n.ssid || "(sans nom)"} — ${n.mac} (canal ${n.channel})`]),
      "— réseaux Wi-Fi récents —");
    if (!bssidEl.value.trim() && known.length) {
      const n = known[0];
      bssidEl.value = n.mac;
      if (!chEl.value) chEl.value = n.channel;
      pick.value = n.mac;
      return;
    }
    if (!chEl.value) {
      const n = ctx.recent.byMac(bssidEl.value.trim());
      if (n && n.channel) chEl.value = n.channel;
    }
  }

  pick.addEventListener("change", (e) => {
    const n = ctx.recent.byMac(e.target.value);
    if (!n) return;
    bssidEl.value = n.mac;
    if (n.channel) chEl.value = n.channel;
  });

  /* --------------------------- état du poste --------------------------- */
  const activeConsole = () => {
    const st = ctx.console.state();
    return st.exists && !st.ended ? st : null;
  };

  function syncDevice() {
    deviceRow.hidden = !!ctx.state.deviceId;
    syncButton();
  }

  // Fin sans relevé (arrêt, délai dépassé) : l'attente locale ne doit pas rester affichée.
  function onConsole(payload) {
    syncButton();
    if (!scanning) return;
    const st = payload || ctx.console.state();
    if (st.exists && st.ended && st.job === "wps") {
      scanning = false;
      renderError("Scan WPS interrompu", st.result?.text || "Le relevé n'a pas abouti.");
    }
  }

  // Un travail WPS en cours se rouvre au clic ; tout autre travail radio reste prioritaire.
  function syncButton() {
    if (runBtn.classList.contains("is-busy")) return;
    const st = activeConsole();
    const running = st && st.job === "wps";
    runBtn.textContent = running ? "Ouvrir le suivi" : "Scanner WPS";
    runBtn.title = running ? `${st.title} — en cours`
      : st ? `Travail ${st.label} en cours — un seul travail radio à la fois`
      : "Écouter les beacons du canal et relever les paramètres WPS (aucune émission)";
    runBtn.disabled = !running && !ctx.state.deviceId;
  }

  /* ------------------------------ résultats ------------------------------ */
  function renderEmpty() {
    host.innerHTML = emptyState("Aucun relevé WPS",
      "Choisissez un réseau ou saisissez un BSSID, puis lancez le scan passif.");
  }

  function renderError(title, sub) {
    host.innerHTML = emptyState(title, sub);
  }

  function renderScanning(bssid, ch, dur) {
    host.innerHTML = `<div class="wps-result-head">
        <span class="mono">${esc(bssid)}</span>
        <span>canal ${esc(String(ch))}</span>
        <span>${esc(String(dur))} s</span>
        <span class="badge warn">Écoute en cours</span>
      </div>
      ${emptyState("Scan WPS en cours", "Écoute passive du canal, aucune trame n'est émise.")}`;
  }

  // Tableau borné : une ligne par AP WPS, tout texte dynamique échappé.
  function renderResult(p) {
    if (!live) return;
    if (!p) return renderEmpty();
    if (p.ok === false) {
      return renderError("Scan WPS impossible", p.err || "Erreur inconnue");
    }
    const aps = sortWps(Array.isArray(p.aps) ? p.aps : []);
    const bssid = p.bssid || "?";
    const ch = p.ch ?? "?";
    const dur = p.dur ?? "?";
    const head = `<div class="wps-result-head">
        <span class="mono">${esc(bssid)}</span>
        <span>canal ${esc(String(ch))}</span>
        <span>${esc(String(dur))} s</span>
        <span class="badge acc">${aps.length} AP WPS</span>
        <span class="badge ${aps.length ? "ok" : "warn"}">${aps.length ? "WPS activé" : "WPS inactif"}</span>
        ${aps.length ? `<span class="muted small">triés par RSSI</span>` : ""}
      </div>`;
    if (!aps.length) {
      host.innerHTML = `${head}
        ${emptyState("Aucun AP WPS",
          `Aucun AP n'annonce WPS sur le canal ${ch} pendant ${dur} s.`)}`;
      return;
    }
    const rows = aps.map((ap) => {
      const manufacturer = ap.manufacturer ? esc(ap.manufacturer) : "—";
      const model = ap.model ? esc(ap.model) : "—";
      const device = ap.device_name ? esc(ap.device_name) : "";
      const rssi = ap.rssi != null && Number.isFinite(Number(ap.rssi)) ? `${ap.rssi} dBm` : "—";
      const dp = dpLabel(ap.dp_id);
      return `<tr>
        <td class="mono">${esc(ap.bssid || "?")}</td>
        <td class="wrap">${esc(ap.ssid || "(masqué)")}</td>
        <td class="num">${esc(String(ap.ch ?? "?"))}</td>
        <td class="num">${esc(rssi)}</td>
        <td class="mono">${esc(wpsVersion(ap.version))}</td>
        <td><span class="badge ok">WPS activé</span> ${stateBadge(ap)}${ap.selected_registrar ? ` <span class="badge acc">registrar</span>` : ""}<span class="wps-sub">DP ID ${esc(dp)}</span></td>
        <td class="wrap"><span class="mono">${esc(methodHex(ap.config_methods))}</span><span class="wps-sub">${esc(methodLabels(ap.config_methods))}</span></td>
        <td class="wrap">${manufacturer}</td>
        <td class="wrap">${model}${device ? `<span class="wps-sub">${device}</span>` : ""}</td>
        <td>${ap.locked ? `<span class="badge bad">verrouillé</span>` : `<span class="muted">non</span>`}</td>
      </tr>`;
    }).join("");
    host.innerHTML = `${head}
      <div class="table-wrap">
        <table class="data wps-table">
          <thead><tr>
            <th>BSSID</th><th>SSID</th><th class="num">Canal</th><th class="num">RSSI ↓</th>
            <th>Version</th><th>WPS · état</th><th>Config methods</th>
            <th>Fabricant</th><th>Modèle</th><th>Verrouillé</th>
          </tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>`;
  }

  /* -------------------------------- scan -------------------------------- */
  function readTarget() {
    const bssid = bssidEl.value.trim();
    const ch = Number(chEl.value);
    const dur = Number(durEl.value);
    if (!BSSID_RE.test(bssid)) {
      toast({ title: "BSSID invalide", kind: "warn" });
      return null;
    }
    if (!Number.isInteger(ch) || ch < 1 || ch > 196) {
      toast({ title: "Canal requis (1–196)", kind: "warn" });
      return null;
    }
    return { bssid, ch, dur };
  }

  async function runScan() {
    if (runBtn.classList.contains("is-busy")) return;
    const st = activeConsole();
    if (st) {
      if (st.job === "wps") {
        ctx.console.reopen();
        return;
      }
      toast({
        title: `Suivi ${st.label} en cours`,
        sub: "Un seul travail radio à la fois : attendez la fin ou arrêtez ce travail.",
        kind: "warn",
      });
      ctx.console.reopen();
      return;
    }
    if (!ctx.state.deviceId) {
      return toast({ title: "Aucun module", sub: "Sélectionnez un module.", kind: "warn" });
    }
    const target = readTarget();
    if (!target) return;

    scanning = true;
    ctx.wps.clear();
    renderScanning(target.bssid, target.ch, target.dur);
    const restore = setBusy(runBtn, "Envoi…");
    const ctl = ctx.console.open({
      job: "wps",
      title: `Scan WPS — ${target.bssid}`,
      subtitle: "Beacons et réponses de sonde · aucune émission",
      device: ctx.state.deviceId,
      steps: ["Envoi au module", "Écoute passive du canal", "Paramètres WPS", "Résultat"],
      fields: [
        ["BSSID", target.bssid],
        ["Canal", String(target.ch)],
        ["Durée", `${target.dur} s`],
        ["Mode", "passif (aucune trame émise)"],
        ["Module", ctx.state.deviceId],
      ],
      maxMs: (target.dur + 45) * 1000,
    });
    ctl.onPayload((p, { log, setState, setResult, stepAdvance }) => {
      if (p.cmd !== "wps") return false;
      if (p.state === "pending") {
        stepAdvance(1, "run");
        log(`Fenêtre d'écoute passive — canal ${p.ch ?? target.ch} · ${p.dur ?? target.dur} s`);
        return true;
      }
      if (p.ok === false) {
        scanning = false;
        stepAdvance(1, "bad");
        log(`Scan WPS refusé : ${p.err || "erreur inconnue"}`, "bad");
        setResult("bad", `Scan WPS impossible (${p.err || "erreur"})`);
        setState("bad", "Échec");
        renderResult(p);
        return true;
      }
      scanning = false;
      const aps = Array.isArray(p.aps) ? p.aps : [];
      stepAdvance(1, "ok");
      log(`Canal ${p.ch ?? "?"} · ${p.dur ?? "?"} s · ${aps.length} AP WPS`,
        aps.length ? "ok" : "warn");
      for (const ap of sortWps(aps)) {
        const lock = ap.locked ? "verrouillé" : (WPS_STATE[Number(ap.state)] || "état inconnu");
        log(`${ap.bssid ?? "?"} · ${ap.ssid || "(masqué)"} · canal ${ap.ch ?? "?"} · ${ap.rssi ?? "?"} dBm`
          + ` · WPS ${wpsVersion(ap.version)} ${lock}`
          + ` · ${methodHex(ap.config_methods)} ${methodLabels(ap.config_methods)}`
          + ` · DP ID ${dpLabel(ap.dp_id)}`, ap.locked ? "warn" : "");
      }
      renderResult(p);
      stepAdvance(2, aps.length ? "ok" : "bad");
      setResult(aps.length ? "ok" : "bad", aps.length
        ? `${aps.length} AP WPS relevé(s) sur le canal ${p.ch ?? "?"}`
        : "Aucun AP WPS sur le canal pendant la fenêtre");
      setState(aps.length ? "ok" : "bad", aps.length ? "Relevé terminé" : "Sans résultat");
      return true;
    });
    try {
      const rid = await ctx.send("wps", { bssid: target.bssid, ch: target.ch, dur: target.dur });
      ctl.bindRid(rid);
      if (rid == null) {
        scanning = false;
        ctl.finish("bad", "Échec");
        renderError("Scan WPS impossible", "La commande n'a pas été acceptée par le serveur.");
        return;
      }
      toast({
        title: "Scan WPS lancé",
        sub: `${target.bssid} · canal ${target.ch} · ${target.dur} s`,
        kind: "ok", ttl: 3000,
      });
    } catch (e) {
      scanning = false;
      ctl.finish("bad", "Échec");
      renderError("Scan WPS impossible", e.message || "Erreur inconnue");
    } finally {
      restore();
      syncButton();
    }
  }

  runBtn.addEventListener("click", runScan);

  /* ---------------------------- abonnements ---------------------------- */
  const offs = [
    ctx.on("recent", fillRecent),
    ctx.on("wps", renderResult),
    ctx.on("jobconsole", onConsole),
    ctx.on("device", syncDevice),
  ];

  fillRecent();
  renderResult(ctx.wps.last);
  syncDevice();

  return () => {
    live = false;
    offs.forEach((off) => off());
  };
}
