// Onglet Evil Twin : portail captif, Deauth et connexion STA avec inventaire du LAN.
import { armButton, disarmButton, esc, setBusy } from "../../../ui/dom.js";
import { toast } from "../../../ui/toast.js";

export const meta = {
  id: "evil",
  label: "Evil Twin",
  order: 30,
  hint: "Portail captif, désauthentification et connexion STA",
};

export function mount(root, ctx) {
  root.innerHTML = `
    <div class="section-head">
      <span class="section-title">Opérations radio</span>
      <span class="spacer"></span>
      <span class="muted small">Evil Twin · Deauth · Connexion STA · Inventaire LAN</span>
    </div>
    <div class="lab-grid">
      <div class="card">
        <div class="card-head"><h2>Evil Twin</h2></div>
        <div class="card-body stack">
          <div class="cfg-grid">
            <div class="cfg-field wide">
              <label class="cfg-k" for="evil-ssid">SSID à cloner</label>
              <div class="cfg-inline">
                <select id="evil-pick" title="SSID vus lors des derniers scans"></select>
                <input id="evil-ssid" placeholder="saisie libre" style="flex:1;min-width:140px">
              </div>
              <span class="cfg-h">nom diffusé par le portail</span>
            </div>
            <div class="cfg-field">
              <label class="cfg-k" for="evil-dur">Durée</label>
              <select id="evil-dur" title="Durée">
                <option value="120">2 min</option>
                <option value="300">5 min</option>
                <option value="600" selected>10 min</option>
                <option value="1800">30 min</option>
              </select>
              <span class="cfg-h">portail actif</span>
            </div>
          </div>
          <div class="row">
            <button class="btn danger" id="evil-run">Lancer le portail</button>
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
                <label class="cfg-k" for="evil-bssid">BSSID cible</label>
                <div class="cfg-inline">
                  <select id="evil-bssid-pick" title="Réseaux vus lors des derniers scans"></select>
                  <input id="evil-bssid" placeholder="aa:bb:cc:dd:ee:ff" style="flex:1;min-width:140px">
                </div>
                <span class="cfg-h">point d'accès visé</span>
              </div>
              <div class="cfg-field">
                <label class="cfg-k" for="evil-ch">Canal</label>
                <input id="evil-ch" type="number" min="1" max="196" placeholder="1–196">
                <span class="cfg-h">canal du BSSID</span>
              </div>
              <div class="cfg-field">
                <label class="cfg-k" for="evil-client">Client</label>
                <input id="evil-client" placeholder="optionnel">
                <span class="cfg-h">MAC ou diffusion</span>
              </div>
              <div class="cfg-field">
                <label class="cfg-k" for="evil-deauth-dur">Durée</label>
                <select id="evil-deauth-dur" title="Durée">
                  <option value="10">10 s</option>
                  <option value="15" selected>15 s</option>
                  <option value="30">30 s</option>
                  <option value="60">60 s</option>
                </select>
                <span class="cfg-h">rafales 802.11</span>
              </div>
            </div>
            <div class="row">
              <button class="btn danger" id="evil-deauth-run">Lancer le Deauth</button>
            </div>
            <p class="note">Rafales de désauthentification sur le canal du BSSID. Le scan est suspendu pendant le travail.</p>
          </div>
        </div>
        <div class="card">
          <div class="card-head"><h2>Connexion STA</h2></div>
          <div class="card-body stack">
            <div class="cfg-grid">
              <div class="cfg-field wide">
                <label class="cfg-k" for="evil-sta-ssid">SSID à joindre</label>
                <div class="cfg-inline">
                  <select id="evil-sta-pick" title="SSID vus lors des derniers scans"></select>
                  <input id="evil-sta-ssid" placeholder="saisie libre" style="flex:1;min-width:140px">
                </div>
                <span class="cfg-h">réseau cible</span>
              </div>
              <div class="cfg-field">
                <label class="cfg-k" for="evil-pass">Mot de passe</label>
                <input id="evil-pass" type="password" placeholder="vide = ouvert" autocomplete="new-password">
                <span class="cfg-h">63 caractères max</span>
              </div>
              <div class="cfg-field">
                <label class="cfg-k" for="evil-lan-dur">Durée de l'audit LAN</label>
                <select id="evil-lan-dur" title="Durée de l'inventaire après le bail DHCP">
                  <option value="30">30 s</option>
                  <option value="60" selected>60 s</option>
                  <option value="90">90 s</option>
                  <option value="120">120 s</option>
                </select>
                <span class="cfg-h">découverte ARP + ports</span>
              </div>
            </div>
            <div class="row">
              <button class="btn" id="evil-sta-run">Rejoindre</button>
              <button class="btn primary" id="evil-lan-run" title="Se connecter puis inventorier le LAN local (résumé JSON seulement)">Inventaire LAN</button>
            </div>
            <p class="note">Suspend le scan le temps d'obtenir une IP, puis rend la main. « Inventaire LAN » enchaîne sur la découverte des hôtes du réseau local (ARP plafonné à /24) et un sondage des ports usuels. Seuls l'IP, le masque, la passerelle, les DNS et un résumé JSON (hôtes, ports, isolation) remontent par la 4G : aucun trafic n'est relayé.</p>
          </div>
        </div>
      </div>
    </div>`;

  const evilPick = root.querySelector("#evil-pick");
  const evilSsid = root.querySelector("#evil-ssid");
  const evilDur = root.querySelector("#evil-dur");
  const evilBtn = root.querySelector("#evil-run");
  const bssidPick = root.querySelector("#evil-bssid-pick");
  const bssidEl = root.querySelector("#evil-bssid");
  const chEl = root.querySelector("#evil-ch");
  const clientEl = root.querySelector("#evil-client");
  const deauthDur = root.querySelector("#evil-deauth-dur");
  const deauthBtn = root.querySelector("#evil-deauth-run");
  const staPick = root.querySelector("#evil-sta-pick");
  const staSsid = root.querySelector("#evil-sta-ssid");
  const passEl = root.querySelector("#evil-pass");
  const lanDur = root.querySelector("#evil-lan-dur");
  const staBtn = root.querySelector("#evil-sta-run");
  const lanBtn = root.querySelector("#evil-lan-run");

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
    const ssids = [...new Set(recent.map((n) => n.ssid).filter(Boolean))].slice(0, 80);
    fillSelect(evilPick, ssids.map((v) => [v, v]), "— SSID récents —");
    fillSelect(staPick, ssids.map((v) => [v, v]), "— SSID récents —");
    fillSelect(bssidPick,
      recent.filter((n) => n.channel)
        .map((n) => [n.mac, `${n.ssid || "(sans nom)"} — ${n.mac} (canal ${n.channel})`]),
      "— réseaux récents —");
  }

  evilPick.addEventListener("change", (e) => {
    if (e.target.value) evilSsid.value = e.target.value;
  });
  staPick.addEventListener("change", (e) => {
    if (e.target.value) staSsid.value = e.target.value;
  });
  bssidPick.addEventListener("change", (e) => {
    const n = ctx.recent.byMac(e.target.value);
    if (!n) return;
    bssidEl.value = n.mac;
    if (n.channel) chEl.value = n.channel;
  });

  /* ------------------------- suivis de bouton ------------------------- */
  function syncEvilButton() {
    if (evilBtn.classList.contains("is-busy")) return;
    const st = ctx.console.state();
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

  evilBtn.addEventListener("click", async () => {
    const st = ctx.console.state();
    if (st.exists && !st.ended && st.job === "evil") {   // suivi Evil Twin en cours : on l'ouvre
      ctx.console.reopen();
      return;
    }
    const ssid = evilSsid.value.trim();
    const dur = Number(evilDur.value);
    if (!ssid) return toast({ title: "SSID cible manquant", kind: "warn" });
    const restore = setBusy(evilBtn, "Envoi…");
    const ctl = ctx.console.open({
      job: "evil",
      title: `Portail — ${ssid}`,
      subtitle: "Portail captif (DNS 192.168.4.1)",
      device: ctx.state.deviceId,
      steps: ["Envoi au module", "Portail actif sur l'ESP", "Résultat"],
      fields: [
        ["SSID", ssid],
        ["Durée", `${dur} s`],
        ["Module", ctx.state.deviceId],
      ],
      maxMs: (dur + 120) * 1000,
    });
    try {
      const rid = await ctx.send("evil", { ssid, dur });
      ctl.bindRid(rid);
      if (rid == null) ctl.finish("bad", "Échec");
    } finally {
      restore();
      syncEvilButton();
    }
  });

  /* ------------------------------ deauth ------------------------------ */
  // Deauth : le premier clic arme le bouton, le second confirme (pas de popup navigateur).
  deauthBtn.addEventListener("click", () => {
    const bssid = bssidEl.value.trim();
    const ch = Number(chEl.value);
    const dur = Number(deauthDur.value);
    const sta = clientEl.value.trim();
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
    const ctl = ctx.console.open({
      job: "deauth",
      title: `Deauth — ${bssid}`,
      subtitle: "Désauthentification 802.11",
      device: ctx.state.deviceId,
      steps: ["Envoi au module", "Rafales sur l'ESP", "Résultat"],
      fields: [
        ["BSSID", bssid], ["Canal", String(ch)], ["Durée", `${dur} s`],
        ["Client", sta || "diffusion"], ["Module", ctx.state.deviceId],
      ],
      maxMs: (dur + 40) * 1000,
    });
    try {
      const rid = await ctx.send("deauth", extra);
      ctl.bindRid(rid);
      if (rid == null) ctl.finish("bad", "Échec");
    } finally {
      restore();
      disarmButton(deauthBtn);
    }
  }

  /* -------------------- connexion STA et inventaire LAN -------------------- */
  // Connexion STA : association longue, donc suivi en console immédiat.
  async function runSta(btn, ssid, pass) {
    const restore = setBusy(btn, "Connexion…");
    const ctl = ctx.console.open({
      job: "sta",
      title: `Connexion STA — ${ssid}`,
      subtitle: "Association au réseau cible",
      device: ctx.state.deviceId,
      steps: ["Envoi au module", "Association sur l'ESP", "Résultat"],
      fields: [
        ["SSID", ssid],
        ["Sécurité", pass ? "clé fournie" : "réseau ouvert"],
        ["Module", ctx.state.deviceId],
      ],
      maxMs: 90000,
    });
    try {
      const rid = await ctx.send("sta", { ssid, pass });
      ctl.bindRid(rid);
      if (rid == null) ctl.finish("bad", "Échec");
    } finally {
      restore();
    }
  }

  // Inventaire LAN : connexion STA puis audit du réseau local, suivi en console immédiat.
  async function runLan(btn, ssid, pass, dur) {
    const restore = setBusy(btn, "Audit…");
    const ctl = ctx.console.open({
      job: "lan",
      title: `Inventaire LAN — ${ssid}`,
      subtitle: "Découverte ARP + sondage TCP · résumé JSON seulement",
      device: ctx.state.deviceId,
      steps: ["Envoi au module", "Bail DHCP sur l'ESP", "Hôtes et ports", "Résultat"],
      fields: [
        ["SSID", ssid],
        ["Sécurité", pass ? "clé fournie" : "réseau ouvert"],
        ["Durée audit", `${dur} s`],
        ["Module", ctx.state.deviceId],
      ],
      maxMs: (dur + 90) * 1000,
    });
    try {
      const rid = await ctx.send("lan", { ssid, pass, dur });
      ctl.bindRid(rid);
      if (rid == null) ctl.finish("bad", "Échec");
    } finally {
      restore();
    }
  }

  staBtn.addEventListener("click", () => {
    const ssid = staSsid.value.trim();
    const pass = passEl.value;
    if (!ssid) return toast({ title: "SSID manquant", kind: "warn" });
    return runSta(staBtn, ssid, pass);
  });

  lanBtn.addEventListener("click", () => {
    const ssid = staSsid.value.trim();
    const pass = passEl.value;
    const dur = Number(lanDur.value);
    if (!ssid) return toast({ title: "SSID manquant", kind: "warn" });
    return runLan(lanBtn, ssid, pass, dur);
  });

  const offs = [
    ctx.on("recent", fillRecent),
    ctx.on("jobconsole", syncEvilButton),
  ];

  fillRecent();
  syncEvilButton();

  return () => { offs.forEach((off) => off()); };
}
