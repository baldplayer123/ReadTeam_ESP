// Vue Commandes : envoi, suivi des acquittements, historique.
import { sendCommand, getAcks, clearData } from "../api.js";
import { on, state } from "../store.js";
import { esc, clock, num } from "../ui/dom.js";
import { toast } from "../ui/toast.js";

const OFFLINE_OPS = [
  ["Désauthentification", "deauth"],
  ["Capture PMKID", "pmkid"],
  ["Capture handshake", "handshake"],
  ["Evil Twin", "evil_twin"],
  ["Portail captif", "portal"],
  ["Tunnel WiFi → 4G", "tunnel"],
];

export function mount(root, ctx) {
  root.innerHTML = `
    <div class="grid cols-2">
      <div class="card">
        <div class="card-head"><h2>Commandes autorisées</h2></div>
        <div class="card-body stack">
          <div class="row">
            <button class="btn primary" data-cmd="scan">Scanner maintenant</button>
            <button class="btn" data-cmd="status">Demander l'état</button>
          </div>
          <div class="row">
            <input id="cm-interval" type="number" min="0" max="3600" step="30" placeholder="intervalle (s)" style="flex:1">
            <button class="btn" data-cmd="interval">Appliquer</button>
          </div>
          <p class="muted" style="margin:0;font-size:12px">Intervalle : 0 = continu, sinon 60 à 3600 s. Les réponses arrivent sur le flux <code>ack</code>.</p>
        </div>
      </div>
      <div class="card">
        <div class="card-head"><h2>Capacités d'audit</h2><span class="spacer"></span><span class="badge warn">non exposées au C2</span></div>
        <div class="card-body stack">
          <div class="row">
            ${OFFLINE_OPS.map(([label, op]) => `<button class="btn" data-op="${op}" title="Disponible quand le firmware exposera la commande ${op}">${esc(label)}</button>`).join("")}
          </div>
          <p class="muted" style="margin:0;font-size:12px">Ces opérations existent côté module mais ne sont pas encore exposées par l'API du serveur ; les boutons seront activés à la publication de la commande correspondante.</p>
        </div>
      </div>
    </div>
    <div class="card">
      <div class="card-head">
        <h2>Données collectées</h2>
        <span class="spacer"></span>
        <span class="badge bad">action destructive</span>
      </div>
      <div class="card-body stack">
        <div class="row">
          <span class="muted">Actuellement :</span>
          <span class="mono" id="cm-counts">—</span>
        </div>
        <div class="row">
          <label class="sr-only" for="cm-scope">Périmètre de la purge</label>
          <select id="cm-scope">
            <option value="captures">Captures (réseaux, observations, sessions)</option>
            <option value="commands">Journal des commandes</option>
            <option value="all">Tout effacer</option>
          </select>
          <input id="cm-confirm" type="text" placeholder="Tapez EFFACER pour confirmer" autocomplete="off" style="flex:1;min-width:220px">
          <button class="btn danger" id="cm-clear" disabled>Purger</button>
        </div>
        <p class="muted" style="margin:0;font-size:12px">Suppression définitive en base SQLite. Les modules et leur état ne sont pas supprimés. L'action est irréversible.</p>
      </div>
    </div>
    <div class="card">
      <div class="card-head"><h2>Journal des commandes</h2><span class="spacer"></span><span class="muted" id="cm-count"></span></div>
      <div class="card-body tight"><ul id="cm-log" style="list-style:none;margin:0;padding:0;font-family:var(--mono);font-size:12px"></ul></div>
    </div>`;

  const pending = new Map(); // rid -> li
  const seen = new Set();    // n d'acquittements déjà affichés (SSE + repli)
  let lastN = 0;

  function logLine(kind, text, sub = "") {
    const li = document.createElement("li");
    li.style.cssText = "padding:7px 12px;border-bottom:1px solid var(--line-soft);display:flex;gap:10px;align-items:baseline";
    const icon = kind === "ok" ? "✔" : kind === "bad" ? "✘" : "…";
    const color = kind === "ok" ? "var(--ok)" : kind === "bad" ? "var(--bad)" : "var(--dim)";
    li.innerHTML = `<span style="color:${color};min-width:14px">${icon}</span>
      <span style="flex:1">${esc(text)}</span>
      ${sub ? `<span class="muted" style="font-size:11px">${esc(sub)}</span>` : ""}`;
    return li;
  }

  function renderAck(a, rid) {
    if (a.n != null) {
      if (seen.has(a.n)) return;
      seen.add(a.n);
      lastN = Math.max(lastN, a.n);
    }
    const p = a.payload || {};
    const ok = p.ok === true || p.ok === undefined && !p.err;
    const summary = p.err ? `${p.cmd || "?"} — erreur : ${p.err}`
      : `${p.cmd || "?"}${p.s != null ? ` = ${p.s}` : ""}${p.fw ? ` · fw ${p.fw}` : ""}`;
    const li = pending.get(rid ?? a.rid);
    if (li) {
      li.dataset.kind = ok ? "ok" : "bad";
      li.firstElementChild.textContent = ok ? "✔" : "✘";
      li.firstElementChild.style.color = ok ? "var(--ok)" : "var(--bad)";
      li.children[1].textContent = summary;
      pending.delete(rid ?? a.rid);
    } else {
      const row = logLine(ok ? "ok" : "bad", summary, `${a.device} · ${clock(a.received_at)}`);
      document.getElementById("cm-log").prepend(row);
    }
    toast({ title: ok ? "Acquittement reçu" : "Commande en erreur", sub: `${a.device} — ${summary}`, kind: ok ? "ok" : "bad", ttl: 4000 });
  }

  async function loadHistory() {
    try {
      const acks = await getAcks(0);
      const list = acks.slice(0, 40).reverse();
      const host = document.getElementById("cm-log");
      host.innerHTML = "";
      for (const a of list) {
        seen.add(a.n);
        lastN = Math.max(lastN, a.n);
        const p = a.payload || {};
        const ok = p.ok === true || (p.ok === undefined && !p.err);
        host.prepend(logLine(ok ? "ok" : "bad",
          `${p.cmd || "?"}${p.s != null ? ` = ${p.s}` : ""}${p.err ? ` — ${p.err}` : ""}`,
          `${a.device} · ${clock(a.received_at)}`));
      }
      document.getElementById("cm-count").textContent = `${acks.length} réponses`;
    } catch { /* ignore */ }
  }

  async function send(cmd, extra = {}) {
    if (!state.deviceId) return toast({ title: "Aucun module", sub: "Sélectionnez un module.", kind: "warn" });
    const li = logLine("wait", `${cmd} → ${state.deviceId}`, "en attente");
    document.getElementById("cm-log").prepend(li);
    try {
      const { rid } = await sendCommand(state.deviceId, cmd, extra);
      li.children[1].textContent = `${cmd} → ${state.deviceId} (rid ${rid})`;
      pending.set(rid, li);
      setTimeout(() => {
        if (pending.get(rid) === li) {
          pending.delete(rid);
          li.firstElementChild.textContent = "✘";
          li.firstElementChild.style.color = "var(--bad)";
          li.lastElementChild.textContent = "pas de réponse (30 s)";
        }
      }, 30000);
    } catch (e) {
      li.firstElementChild.textContent = "✘";
      li.firstElementChild.style.color = "var(--bad)";
      li.lastElementChild.textContent = e.message;
    }
  }

  root.querySelectorAll("[data-cmd]").forEach((b) => b.addEventListener("click", () => {
    if (b.dataset.cmd === "interval") {
      const v = root.querySelector("#cm-interval").value;
      if (v === "") return toast({ title: "Intervalle manquant", kind: "warn" });
      send("interval", { s: Number(v) });
    } else {
      send(b.dataset.cmd);
    }
  }));

  /* ---- Purge des données ---- */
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
      if (scope !== "captures") loadHistory().catch(() => {});
      confirmInput.value = "";
      ctx.refresh?.();
    } catch (e) {
      toast({ title: "Purge refusée", sub: e.message, kind: "bad" });
    } finally {
      clearBtn.textContent = "Purger";
      clearBtn.disabled = confirmInput.value.trim().toUpperCase() !== "EFFACER";
    }
  });

  const offSum = on("summary", renderCounts);
  renderCounts();

  const offAck = on("ack", (a) => renderAck(a, a.rid));
  loadHistory();

  // Repli si le flux SSE n'est pas disponible : interrogation périodique.
  const poll = setInterval(async () => {
    if (state.stream === "open") return;
    try {
      const acks = await getAcks(lastN);
      for (const a of acks.slice().reverse()) renderAck(a, a.rid);
    } catch { /* ignorer */ }
  }, 6000);

  return { destroy() { offAck(); offSum(); clearInterval(poll); }, refresh: loadHistory };
}
