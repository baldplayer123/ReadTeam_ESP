// Onglet LAN : audit du réseau local après connexion STA (segmentation et services).
import { copyToClipboard, emptyState, esc, setBusy } from "../../../ui/dom.js";
import { toast } from "../../../ui/toast.js";

export const meta = {
  id: "lan",
  label: "LAN",
  order: 60,
  hint: "Hôtes, ports et isolation des réseaux locaux reconnus",
};

const COPY_ICON = '<svg class="ic-copy" viewBox="0 0 14 14" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="5" width="7" height="7" rx="1.5"/><path d="M9 3.5V3a1.5 1.5 0 0 0-1.5-1.5H3A1.5 1.5 0 0 0 1.5 3v4.5A1.5 1.5 0 0 0 3 9h.5"/></svg>';
const DONE_ICON = '<svg class="ic-done" viewBox="0 0 14 14" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m2.5 7.5 3 3 6-6.5"/></svg>';

// Statuts d'isolation publiés par le travail lan (AP isolation / segmentation du LAN).
const ISOLATION = {
  non: { label: "aucune", cls: "acc", detail: "d'autres hôtes répondent" },
  probable: { label: "probable", cls: "warn", detail: "seule la passerelle répond" },
  strict: { label: "stricte", cls: "warn", detail: "bail /31 ou /32" },
  inconnu: { label: "indéterminée", cls: "", detail: "aucune réponse" },
};

// Ports usuels du sondage TCP : libellé court pour l'infobulle, couleur selon le service.
const PORT_INFO = {
  22: ["SSH", "warn"],
  53: ["DNS", "acc"],
  80: ["HTTP", "acc"],
  443: ["HTTPS", "acc"],
  445: ["SMB", "warn"],
  3389: ["RDP", "warn"],
  8080: ["HTTP alternatif", "acc"],
  8443: ["HTTPS alternatif", "acc"],
};

// Le dernier inventaire vit en mémoire, jamais en base : l'ACK n'est pas persisté côté serveur.
const renderers = new Set();
let lastLan = null;

function remember(entry) {
  lastLan = entry;
  for (const render of renderers) {
    try { render(); } catch (e) { console.error(e); }
  }
}

// Tri par IP numérique (une adresse invalide passe en fin de tableau).
function ipValue(ip) {
  const parts = String(ip ?? "").split(".");
  if (parts.length !== 4) return Number.MAX_SAFE_INTEGER;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return Number.MAX_SAFE_INTEGER;
    const n = Number(part);
    if (n > 255) return Number.MAX_SAFE_INTEGER;
    value = value * 256 + n;
  }
  return value;
}

function macCell(mac) {
  if (!mac) return '<span class="muted">—</span>';
  return `<span class="copy-cell">
    <span class="mono">${esc(mac)}</span>
    <button type="button" class="copy-btn" data-copy="${esc(mac)}" title="Copier l'adresse" aria-label="Copier l'adresse ${esc(mac)}">${COPY_ICON}${DONE_ICON}</button>
  </span>`;
}

function portBadges(ports) {
  const list = Array.isArray(ports) ? ports.slice().sort((a, b) => Number(a) - Number(b)) : [];
  if (!list.length) return '<span class="muted">—</span>';
  return list.map((port) => {
    const [label, cls] = PORT_INFO[Number(port)] || ["port ouvert", ""];
    return `<span class="badge ${cls}" title="${esc(label)}">${esc(String(port))}</span>`;
  }).join(" ");
}

export function mount(root, ctx) {
  root.innerHTML = `
    <div class="section-head">
      <span class="section-title">LAN</span>
      <span class="muted small">Audit du réseau local après connexion STA</span>
    </div>
    <div class="stack">
      <div class="card">
        <div class="card-head">
          <h2>Nouvel inventaire</h2>
          <span class="spacer"></span>
          <span class="muted small mono">ARP + TCP</span>
        </div>
        <div class="card-body stack">
          <div class="cfg-grid">
            <div class="cfg-field wide">
              <label class="cfg-k" for="lan-pick">Réseau récent</label>
              <select id="lan-pick" title="SSID vus lors des derniers scans"></select>
              <span class="cfg-h">pré-remplit le SSID cible</span>
            </div>
            <div class="cfg-field wide">
              <label class="cfg-k" for="lan-ssid">SSID cible</label>
              <input id="lan-ssid" maxlength="32" placeholder="saisie libre">
              <span class="cfg-h">32 caractères max</span>
            </div>
            <div class="cfg-field">
              <label class="cfg-k" for="lan-pass">Mot de passe</label>
              <input id="lan-pass" type="password" maxlength="63" placeholder="vide = ouvert" autocomplete="new-password">
              <span class="cfg-h">63 caractères max</span>
            </div>
            <div class="cfg-field">
              <label class="cfg-k" for="lan-dur">Durée</label>
              <select id="lan-dur" title="Durée de l'audit LAN">
                <option value="30">30 s</option>
                <option value="60" selected>60 s</option>
                <option value="120">120 s</option>
              </select>
              <span class="cfg-h">découverte ARP + ports</span>
            </div>
          </div>
          <div class="labo">
            <div class="labo-head">
              <span class="dot bad" aria-hidden="true"></span>
              <h3>Audit réservé à un réseau de laboratoire</h3>
              <span class="spacer"></span>
              <span class="muted small">radio suspendue</span>
            </div>
            <p class="labo-note">Pendant l'audit, le scan Wi-Fi et le portail Evil Twin sont suspendus : le module s'associe à la cible, prend un bail DHCP puis sonde le réseau local. La cible doit être un réseau de laboratoire dont vous êtes responsable.</p>
          </div>
          <div class="row">
            <button class="btn primary" id="lan-run" title="Se connecter puis inventorier le réseau local">Lancer l'audit LAN</button>
            <span class="spacer"></span>
            <span class="muted small" id="lan-status"></span>
          </div>
        </div>
      </div>
      <div class="card">
        <div class="card-head">
          <h2>Dernier inventaire</h2>
          <span class="spacer"></span>
          <span class="muted small">non persisté côté serveur</span>
        </div>
        <div class="card-body" id="lan-result" aria-live="polite"></div>
      </div>
    </div>`;

  const pick = root.querySelector("#lan-pick");
  const ssidEl = root.querySelector("#lan-ssid");
  const passEl = root.querySelector("#lan-pass");
  const durEl = root.querySelector("#lan-dur");
  const runBtn = root.querySelector("#lan-run");
  const statusEl = root.querySelector("#lan-status");
  const resultEl = root.querySelector("#lan-result");

  let prefilled = false;

  /* ---------------------------- sélecteurs ---------------------------- */
  function fillSelect(sel, values, placeholder) {
    if (!sel) return;
    const cur = sel.value;
    sel.innerHTML = `<option value="">${esc(placeholder)}</option>`
      + values.map((v) => `<option value="${esc(v)}">${esc(v)}</option>`).join("");
    if ([...sel.options].some((o) => o.value === cur)) sel.value = cur;
  }

  function fillRecent() {
    const ssids = [...new Set(ctx.recent.list.map((n) => n.ssid).filter(Boolean))].slice(0, 80);
    fillSelect(pick, ssids, "— SSID récents —");
    if (prefilled) return;
    if (!ssidEl.value && ssids.length) {
      ssidEl.value = ssids[0];
      pick.value = ssids[0];
    }
    prefilled = true;
  }

  pick.addEventListener("change", (e) => {
    if (e.target.value) ssidEl.value = e.target.value;
  });

  /* ---------------------------- rendu résultat ---------------------------- */
  function renderLast() {
    if (!lastLan) {
      resultEl.innerHTML = emptyState("Aucun inventaire pour l'instant",
        "Renseignez un réseau de laboratoire puis lancez l'audit.");
      return;
    }
    if (lastLan.kind === "failure") {
      resultEl.innerHTML = `<div class="stack">
        ${emptyState("Aucune réponse de l'inventaire", lastLan.text)}
        <p class="note">Résultat conservé en mémoire dans cet onglet : il n'est pas enregistré côté serveur et disparaît au rechargement de la page.</p>
      </div>`;
      return;
    }

    const p = lastLan.payload || {};
    const hosts = (Array.isArray(p.hosts) ? p.hosts.slice() : [])
      .sort((a, b) => ipValue(a?.ip) - ipValue(b?.ip));
    const dns = (Array.isArray(p.dns) ? p.dns : []).filter(Boolean);
    const found = Number.isFinite(Number(p.found)) ? Number(p.found) : hosts.length;
    const scanned = p.scanned == null ? "—" : String(p.scanned);
    const portsTotal = hosts.reduce((n, h) => n + (Array.isArray(h?.ports) ? h.ports.length : 0), 0);
    const open = Number.isFinite(Number(p.open)) ? Number(p.open) : portsTotal;
    const prefix = p.prefix == null || p.prefix === "" ? "" : `/${p.prefix}`;
    const addr = `${p.ip || "—"}${prefix}`;
    const iso = ISOLATION[p.isolation]
      || { label: String(p.isolation ?? "inconnue"), cls: "", detail: "statut non reconnu" };

    const rows = hosts.map((h) => `<tr>
      <td class="mono">${esc(h?.ip || "?")}</td>
      <td>${macCell(h?.mac)}</td>
      <td>${h?.gw ? '<span class="badge acc">passerelle</span>' : '<span class="muted">—</span>'}</td>
      <td>${portBadges(h?.ports)}</td>
    </tr>`).join("");

    const table = hosts.length
      ? `<div class="table-wrap">
          <table class="data">
            <thead><tr><th>Adresse</th><th>MAC</th><th>Rôle</th><th>Ports ouverts</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>`
      : emptyState("Aucune réponse sur le réseau local",
        found > 0
          ? "Les hôtes détectés n'ont pas pu être détaillés."
          : "Aucun hôte n'a répondu à la découverte ARP pendant la fenêtre d'audit.");

    resultEl.innerHTML = `<div class="stack">
      <div class="grid kpi">
        <div class="kpi-tile">
          <div class="label">Adresse</div>
          <div class="value text mono">${esc(addr)}</div>
          <div class="sub">masque ${esc(p.mask || "—")}${dns.length ? ` · DNS ${esc(dns.join(" · "))}` : ""}</div>
        </div>
        <div class="kpi-tile">
          <div class="label">Passerelle</div>
          <div class="value text mono">${esc(p.gw || "—")}</div>
          <div class="sub">${p.gw_seen ? '<span class="badge ok">vue</span>' : '<span class="badge bad">sans réponse</span>'}</div>
        </div>
        <div class="kpi-tile">
          <div class="label">Isolation</div>
          <div class="value text"><span class="badge ${iso.cls}">${esc(iso.label)}</span></div>
          <div class="sub">${esc(iso.detail)}</div>
        </div>
        <div class="kpi-tile">
          <div class="label">Hôtes</div>
          <div class="value">${esc(String(found))}</div>
          <div class="sub">sur ${esc(scanned)} adresses scannées</div>
        </div>
        <div class="kpi-tile">
          <div class="label">Ports ouverts</div>
          <div class="value">${esc(String(open))}</div>
          <div class="sub">sondage TCP borné</div>
        </div>
      </div>
      <div class="row">
        <span class="muted small">SSID <span class="mono">${esc(p.ssid || "—")}</span></span>
      </div>
      ${table}
      <p class="note">Résultat conservé en mémoire dans cet onglet : il n'est pas enregistré côté serveur et disparaît au rechargement de la page. Le scan reprend à la fin de l'audit.</p>
    </div>`;
  }

  resultEl.addEventListener("click", (e) => {
    const btn = e.target.closest(".copy-btn[data-copy]");
    if (!btn || !resultEl.contains(btn)) return;
    copyToClipboard(btn.dataset.copy, btn);
  });

  /* ------------------------- envoi et suivi ------------------------- */
  function syncStatus() {
    if (runBtn.classList.contains("is-busy")) return;
    const device = ctx.state.deviceId;
    const st = ctx.console.state();
    const running = st.exists && !st.ended;
    const lanRunning = running && st.job === "lan";

    runBtn.textContent = lanRunning ? "Ouvrir le suivi" : "Lancer l'audit LAN";
    runBtn.title = lanRunning ? `${st.title} — en cours`
      : device ? "Se connecter puis inventorier le réseau local"
      : "Aucun module sélectionné";

    if (!device) statusEl.textContent = "Aucun module sélectionné";
    else if (lanRunning) statusEl.textContent = "Inventaire LAN en cours";
    else if (running) statusEl.textContent = `${st.label || "Travail radio"} en cours — un seul travail radio à la fois`;
    else statusEl.textContent = `Module ${device}`;
  }

  async function runAudit() {
    const st = ctx.console.state();
    if (st.exists && !st.ended) {
      if (st.job === "lan") {
        ctx.console.reopen();
        return;
      }
      toast({
        title: "Travail radio en cours",
        sub: `${st.label || "Un travail"} utilise déjà la radio : attendez sa fin ou arrêtez-le.`,
        kind: "warn",
      });
      ctx.console.reopen();
      return;
    }
    if (!ctx.state.deviceId) {
      toast({
        title: "Aucun module",
        sub: "Sélectionnez un module dans la barre supérieure.",
        kind: "warn",
      });
      return;
    }

    const ssid = ssidEl.value.trim();
    const pass = passEl.value;
    const dur = Number(durEl.value);
    if (!ssid) {
      toast({ title: "SSID cible manquant", sub: "Choisissez un réseau récent ou saisissez le SSID.", kind: "warn" });
      ssidEl.focus();
      return;
    }
    if (ssid.length > 32) return toast({ title: "SSID trop long", sub: "32 caractères maximum.", kind: "warn" });
    if (pass.length > 63) return toast({ title: "Mot de passe trop long", sub: "63 caractères maximum.", kind: "warn" });
    if (![30, 60, 120].includes(dur)) return toast({ title: "Durée invalide", kind: "warn" });

    const restore = setBusy(runBtn, "Envoi…");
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

    let lanSeen = false;
    ctl.onPayload((p) => {
      if (p.cmd === "lan") {
        if (p.state === "pending") return false;
        lanSeen = true;
        if (p.ok === false) {
          remember({ kind: "failure", text: `Inventaire refusé : ${p.err || "erreur inconnue"}.` });
        } else {
          remember({ kind: "data", payload: p });
        }
        return false;
      }
      if (p.cmd === "job" && p.job === "lan" && p.ok === false && !lanSeen) {
        remember({
          kind: "failure",
          text: `Le module n'a pas renvoyé d'inventaire (${p.err || "association ou bail DHCP impossible"}).`,
        });
      }
      return false;
    });

    try {
      const rid = await ctx.send("lan", { ssid, pass, dur });
      ctl.bindRid(rid);
      if (rid == null) {
        ctl.finish("bad", "Échec de l'envoi");
        remember({
          kind: "failure",
          text: "La commande d'audit n'a pas été acceptée par le serveur.",
        });
        return;
      }
      toast({ title: "Audit LAN lancé", sub: `${ssid} · ${dur} s`, kind: "ok", ttl: 3000 });
    } finally {
      restore();
      syncStatus();
    }
  }

  runBtn.addEventListener("click", runAudit);

  const offs = [
    ctx.on("recent", fillRecent),
    ctx.on("jobconsole", syncStatus),
    ctx.on("device", syncStatus),
  ];

  renderers.add(renderLast);
  renderLast();
  fillRecent();
  syncStatus();

  return () => {
    renderers.delete(renderLast);
    offs.forEach((off) => off?.());
  };
}
