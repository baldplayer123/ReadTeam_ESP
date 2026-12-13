// Onglet Captures : PMKID, handshake WPA2, sélecteur de cible et détection WPS passive.
import { esc, setBusy, wpa2CaptureSupport } from "../../../ui/dom.js";
import { toast } from "../../../ui/toast.js";
import { WPS_STATE, wpsDpId, wpsMethods, wpsVersion } from "../shared.js";

export const meta = {
  id: "captures",
  label: "Captures",
  order: 20,
  hint: "PMKID, handshake WPA2 et relevé WPS passif",
};

export function mount(root, ctx) {
  root.innerHTML = `
    <div class="section-head">
      <span class="section-title">Captures</span>
      <span class="muted small">PMKID · Handshake WPA2 · paramètres WPS</span>
    </div>
    <div class="lab-grid">
      <div class="card lab-span">
        <div class="card-head">
          <h2>Captures WPA2</h2>
          <span class="spacer"></span>
          <span class="muted small mono">hashcat -m 22000</span>
        </div>
        <div class="card-body stack">
          <div class="cfg-grid">
            <div class="cfg-field wide">
              <label class="cfg-k" for="cap-pick">Réseau récent</label>
              <select id="cap-pick" title="Réseaux Wi-Fi vus récemment, SSID visible et canal connu"></select>
              <span class="cfg-h">remplit le BSSID, le SSID et le canal</span>
            </div>
            <div class="cfg-field">
              <label class="cfg-k" for="cap-bssid">BSSID</label>
              <input id="cap-bssid" class="mono" placeholder="aa:bb:cc:dd:ee:ff">
              <span class="cfg-h">point d'accès visé</span>
            </div>
            <div class="cfg-field">
              <label class="cfg-k" for="cap-ssid">SSID</label>
              <input id="cap-ssid" placeholder="nom en clair">
              <span class="cfg-h">exigé pour la capture</span>
            </div>
            <div class="cfg-field">
              <label class="cfg-k" for="cap-ch">Canal</label>
              <input id="cap-ch" type="number" min="1" max="196" placeholder="1–196">
              <span class="cfg-h">canal du BSSID</span>
            </div>
            <div class="cfg-field">
              <label class="cfg-k" for="cap-pmkid-dur">Durée PMKID</label>
              <select id="cap-pmkid-dur" title="Durée d'écoute du PMKID">
                <option value="10">10 s</option>
                <option value="15" selected>15 s</option>
                <option value="20">20 s</option>
                <option value="30">30 s</option>
                <option value="60">60 s</option>
              </select>
              <span class="cfg-h">hash WPA*01*</span>
            </div>
            <div class="cfg-field">
              <label class="cfg-k" for="cap-hs-dur">Durée Handshake</label>
              <select id="cap-hs-dur" title="Durée d'écoute du handshake M1+M2">
                <option value="10">10 s</option>
                <option value="15">15 s</option>
                <option value="20" selected>20 s</option>
                <option value="30">30 s</option>
                <option value="60">60 s</option>
              </select>
              <span class="cfg-h">hash WPA*02*</span>
            </div>
          </div>
          <p class="note" id="cap-compat" role="status" aria-live="polite">Choisissez un réseau récent ou saisissez une cible manuelle.</p>
          <div class="row">
            <button class="btn primary cap-run" id="cap-pmkid-run" title="Capturer un PMKID seul (hash WPA*01*)">
              <span class="cap-txt">Capturer PMKID</span><span class="cap-tag">WPA*01*</span>
            </button>
            <button class="btn primary cap-run" id="cap-hs-run" title="Capturer un handshake WPA2 M1+M2 seul (hash WPA*02*)">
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
              <label class="cfg-k" for="cap-wps-pick">Réseau récent</label>
              <select id="cap-wps-pick" title="Réseaux Wi-Fi vus récemment, SSID visible et canal connu"></select>
              <span class="cfg-h">remplit le BSSID et le canal</span>
            </div>
            <div class="cfg-field">
              <label class="cfg-k" for="cap-wps-bssid">BSSID</label>
              <input id="cap-wps-bssid" class="mono" placeholder="aa:bb:cc:dd:ee:ff">
              <span class="cfg-h">AP visé, classé en tête</span>
            </div>
            <div class="cfg-field">
              <label class="cfg-k" for="cap-wps-ch">Canal</label>
              <input id="cap-wps-ch" type="number" min="1" max="196" placeholder="1–196">
              <span class="cfg-h">canal écouté</span>
            </div>
            <div class="cfg-field">
              <label class="cfg-k" for="cap-wps-dur">Durée d'écoute</label>
              <select id="cap-wps-dur" title="Fenêtre d'écoute passive">
                <option value="10">10 s</option>
                <option value="20" selected>20 s</option>
                <option value="30">30 s</option>
                <option value="60">60 s</option>
              </select>
              <span class="cfg-h">aucune émission</span>
            </div>
          </div>
          <div class="row">
            <button class="btn primary" id="cap-wps-run" title="Écouter les beacons du canal et relever les paramètres WPS (aucune émission)">Scanner WPS</button>
            <span class="spacer"></span>
            <span class="muted small">passif · sans association</span>
          </div>
          <div class="wps-result" id="cap-wps-result" hidden></div>
          <p class="note">Écoute passive des beacons et réponses de sonde du canal : l'IE 221 (WPS 1.0) donne la version, l'état, le Selected Registrar, le Device Password ID, les Config Methods, le fabricant, le modèle, le nom d'appareil et le verrouillage AP Setup Locked. Le scan est suspendu, aucune trame n'est émise et aucune association n'est tentée.</p>
        </div>
      </div>
    </div>`;

  const pick = root.querySelector("#cap-pick");
  const bssidEl = root.querySelector("#cap-bssid");
  const ssidEl = root.querySelector("#cap-ssid");
  const chEl = root.querySelector("#cap-ch");
  const pmkidBtn = root.querySelector("#cap-pmkid-run");
  const hsBtn = root.querySelector("#cap-hs-run");
  const compatEl = root.querySelector("#cap-compat");
  const wpsBtn = root.querySelector("#cap-wps-run");
  const wpsPick = root.querySelector("#cap-wps-pick");
  const wpsBssid = root.querySelector("#cap-wps-bssid");
  const wpsCh = root.querySelector("#cap-wps-ch");
  const wpsDur = root.querySelector("#cap-wps-dur");
  const wpsHost = root.querySelector("#cap-wps-result");

  /* ---------------------------- sélecteurs ---------------------------- */
  function fillSelect(sel, entries, placeholder) {
    if (!sel) return;
    const cur = sel.value;
    sel.innerHTML = `<option value="">${esc(placeholder)}</option>`
      + entries.map(([v, label]) => `<option value="${esc(v)}">${esc(label)}</option>`).join("");
    if ([...sel.options].some((o) => o.value === cur)) sel.value = cur;
  }

  function fillRecent() {
    const recent = ctx.recent.list;
    fillSelect(pick,
      recent.filter((n) => n.ssid && n.channel)
        .map((n) => ({ n, c: wpa2CaptureSupport(n.auth) }))
        .filter(({ c }) => c.status !== "incompatible")
        .map(({ n, c }) => [n.mac,
          `${n.ssid} — ${n.mac} (canal ${n.channel})`
            + (c.transition ? " · transition WPA2/WPA3"
              : c.status === "unknown" ? " · compatibilité à confirmer" : "")]),
      "— réseaux Wi-Fi récents —");
    fillSelect(wpsPick,
      recent.filter((n) => n.ssid && n.channel)
        .map((n) => [n.mac, `${n.ssid} — ${n.mac} (canal ${n.channel})`]),
      "— réseaux Wi-Fi récents —");
    syncCaptureTarget();
  }

  pick.addEventListener("change", (e) => {
    const n = ctx.recent.byMac(e.target.value);
    if (!n) return;
    bssidEl.value = n.mac;
    ssidEl.value = n.ssid || "";
    if (n.channel) chEl.value = n.channel;
    syncCaptureTarget();
  });
  wpsPick.addEventListener("change", (e) => {
    const n = ctx.recent.byMac(e.target.value);
    if (!n) return;
    wpsBssid.value = n.mac;
    if (n.channel) wpsCh.value = n.channel;
  });

  for (const el of [bssidEl, ssidEl, chEl]) el.addEventListener("input", syncCaptureTarget);

  /* ------------------------- garde-fou WPA2 ------------------------- */
  // Une cible absente des réseaux récents n'a pas d'AuthMode connu : indéterminé, jamais bloqué.
  function captureTargetState() {
    const bssid = bssidEl.value.trim();
    const ssid = ssidEl.value.trim();
    const known = ctx.recent.byMac(bssid);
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
    compatEl.textContent = captureCompatText(captureTargetState());
    syncCaptureButtons();
  }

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
    const st = ctx.console.state();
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

  function syncWpsButton() {
    if (!wpsBtn || wpsBtn.classList.contains("is-busy")) return;
    const st = ctx.console.state();
    const running = st.exists && !st.ended && st.job === "wps";
    wpsBtn.textContent = running ? "Ouvrir le suivi" : "Scanner WPS";
    wpsBtn.title = running ? `${st.title} — en cours`
      : "Écouter les beacons du canal et relever les paramètres WPS (aucune émission)";
  }

  /* ------------------------------- WPS ------------------------------- */
  // Relevé WPS : tableau borné, une ligne par AP, tout texte échappé.
  function renderWpsPanel(p) {
    if (!p) return;
    wpsHost.hidden = false;
    if (p.ok === false) {
      wpsHost.innerHTML = `<p class="wps-empty bad">Scan WPS refusé : ${esc(p.err || "erreur inconnue")}</p>`;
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
      wpsHost.innerHTML = `${head}<p class="wps-empty">Aucun AP n'annonce WPS sur ce canal pendant la fenêtre d'écoute.</p>`;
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
    wpsHost.innerHTML = `${head}
      <div class="table-wrap">
        <table class="data wps-table">
          <thead><tr><th>BSSID</th><th>SSID</th><th class="num">Canal</th><th class="num">RSSI</th>
            <th>État</th><th>Version</th><th>Méthodes · DP ID</th><th>Appareil</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>`;
  }

  renderWpsPanel(ctx.wps.last);

  // Écoute seule : aucune trame n'est émise, aucune association n'est tentée. Le relevé est
  // publié avec cmd:"wps" et rendu dans le tableau de la carte et dans la console du travail.
  async function runWps() {
    const bssid = wpsBssid.value.trim();
    const ch = Number(wpsCh.value);
    const dur = Number(wpsDur.value);
    if (!/^([0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}$/.test(bssid)) {
      return toast({ title: "BSSID invalide", kind: "warn" });
    }
    if (!ch || ch < 1 || ch > 196) {
      return toast({ title: "Canal requis (1–196)", kind: "warn" });
    }
    const st = ctx.console.state();
    if (st.exists && !st.ended && st.job === "wps") { ctx.console.reopen(); return; }
    if (!ctx.state.deviceId) {
      return toast({ title: "Aucun module", sub: "Sélectionnez un module.", kind: "warn" });
    }
    wpsHost.hidden = true;
    wpsHost.innerHTML = "";                     // ancien relevé effacé
    ctx.wps.clear();
    const restore = setBusy(wpsBtn, "Envoi…");
    const ctl = ctx.console.open({
      job: "wps",
      title: `Scan WPS — ${bssid}`,
      subtitle: "Beacons et réponses de sonde · aucune émission",
      device: ctx.state.deviceId,
      steps: ["Envoi au module", "Écoute passive du canal", "Paramètres WPS", "Résultat"],
      fields: [
        ["BSSID", bssid], ["Canal", String(ch)], ["Durée", `${dur} s`],
        ["Mode", "passif (aucune trame émise)"], ["Module", ctx.state.deviceId],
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
      const rid = await ctx.send("wps", { bssid, ch, dur });
      ctl.bindRid(rid);
      if (rid == null) ctl.finish("bad", "Échec");
    } finally {
      restore();
      syncWpsButton();
    }
  }

  wpsBtn.addEventListener("click", runWps);

  /* --------------------------- captures --------------------------- */
  // Cible commune aux deux travaux ; le format du hash dépend du bouton choisi.
  function readCaptureTarget() {
    const bssid = bssidEl.value.trim();
    const ssid = ssidEl.value.trim();
    const ch = Number(chEl.value);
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
    const known = ctx.recent.byMac(bssid);
    return { bssid, ssid, ch, compat: wpa2CaptureSupport(known ? known.auth : "") };
  }

  // Envoie uniquement la commande du bouton cliqué : ni « capture », ni bascule vers l'autre type.
  async function runCapture(btn, job) {
    const st = ctx.console.state();
    if (st.exists && !st.ended) {
      if (st.job === job) { ctx.console.reopen(); return; }       // même travail : on rouvre
      if (st.job === "pmkid" || st.job === "handshake") {         // l'autre capture garde sa console
        toast({
          title: `Suivi ${st.label} en cours`,
          sub: "Attendez la fin ou arrêtez ce travail avant de lancer l'autre capture.",
          kind: "warn",
        });
        ctx.console.reopen();
        return;
      }
    }
    if (!ctx.state.deviceId) return toast({ title: "Aucun module", sub: "Sélectionnez un module.", kind: "warn" });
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
    const dur = Number(root.querySelector(pmkid ? "#cap-pmkid-dur" : "#cap-hs-dur").value);
    const restore = setBusy(btn, "Envoi…");
    const ctl = ctx.console.open({
      job,
      title: `${pmkid ? "PMKID" : "Handshake WPA2"} — ${target.ssid}`,
      subtitle: pmkid ? "Hash WPA*01* · PMKID" : "Hash WPA*02* · paire M1+M2",
      device: ctx.state.deviceId,
      steps: [
        "Envoi au module",
        pmkid ? "Écoute PMKID · WPA*01*" : "Écoute handshake · WPA*02*",
        "Résultat",
      ],
      fields: [
        ["BSSID", target.bssid], ["SSID", target.ssid], ["Canal", String(target.ch)],
        ["Format", pmkid ? "WPA*01* (PMKID)" : "WPA*02* (M1+M2)"],
        ["Durée", `${dur} s`], ["Module", ctx.state.deviceId],
      ],
      maxMs: (dur + 60) * 1000,
    });
    try {
      const rid = await ctx.send(job, { bssid: target.bssid, ssid: target.ssid, ch: target.ch, dur });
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
      syncCaptureButtons();
    }
  }

  pmkidBtn.addEventListener("click", () => runCapture(pmkidBtn, "pmkid"));
  hsBtn.addEventListener("click", () => runCapture(hsBtn, "handshake"));

  /* ---------------------------- abonnements ---------------------------- */
  const offs = [
    ctx.on("recent", fillRecent),
    ctx.on("jobconsole", () => { syncCaptureButtons(); syncWpsButton(); }),
    ctx.on("wps", renderWpsPanel),
  ];

  fillRecent();
  syncCaptureButtons();
  syncWpsButton();

  return () => { offs.forEach((off) => off()); };
}
