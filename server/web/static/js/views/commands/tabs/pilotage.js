// Onglet Pilotage : session de scan, présets, réglages radio et purge des données.
import { num } from "../../../ui/dom.js";
import { toast } from "../../../ui/toast.js";
import { clearData } from "../../../api.js";
import { PRESETS } from "../shared.js";

export const meta = {
  id: "pilotage",
  label: "Pilotage",
  order: 10,
  hint: "Session de scan, réglages radio et maintenance des données",
};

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
          <span class="badge" id="pil-cfg-badge">réglages</span>
        </div>
        <div class="card-body stack">
          <div class="seg block" id="pil-presets" role="radiogroup" aria-label="Présets de session">
            <button type="button" role="radio" data-preset="fixed" aria-checked="false">Fixe <span class="seg-sub">300 s</span></button>
            <button type="button" role="radio" data-preset="mobile" aria-checked="false">Mobile continu</button>
            <button type="button" role="radio" data-preset="stealth" aria-checked="false">Furtif passif</button>
          </div>
          <div class="cfg-grid">
            <div class="cfg-field">
              <label class="cfg-k" for="pil-interval">Intervalle</label>
              <input id="pil-interval" type="number" min="0" max="3600" step="30" placeholder="0 = continu">
              <span class="cfg-h">0 ou 60 à 3600 s</span>
            </div>
            <div class="cfg-field">
              <label class="cfg-k" for="pil-passes">Passes Wi-Fi</label>
              <select id="pil-passes" title="Passes Wi-Fi par session">
                <option value="1">1 passe</option>
                <option value="2" selected>2 passes</option>
                <option value="3">3 passes</option>
              </select>
              <span class="cfg-h">balayage 2,4/5 GHz</span>
            </div>
            <div class="cfg-field">
              <label class="cfg-k" for="pil-ble">Durée BLE</label>
              <select id="pil-ble" title="Durée du scan BLE par session">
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
              <label class="check pill" for="pil-passive" title="Aucune émission : Wi-Fi et BLE en écoute passive">
                <input type="checkbox" id="pil-passive"> Écoute passive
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
      <span class="section-title">Maintenance</span>
      <span class="spacer"></span>
      <span class="badge bad">destructif</span>
    </div>
    <div class="card">
      <div class="card-head"><h2>Données collectées</h2></div>
      <div class="card-body stack">
        <div class="row">
          <span class="muted">Actuellement :</span>
          <span class="mono" id="pil-counts">—</span>
        </div>
        <div class="row">
          <label class="sr-only" for="pil-scope">Périmètre</label>
          <select id="pil-scope">
            <option value="captures">Captures (réseaux, observations, sessions)</option>
            <option value="commands">Journal des commandes</option>
            <option value="all">Tout effacer</option>
          </select>
          <input id="pil-confirm" type="text" placeholder="Tapez EFFACER pour confirmer" autocomplete="off" style="flex:1;min-width:220px">
          <button class="btn danger" id="pil-clear" disabled>Purger</button>
        </div>
        <p class="note">Suppression définitive en base SQLite. Les modules ne sont pas supprimés.</p>
      </div>
    </div>`;

  const iv = root.querySelector("#pil-interval");
  const passes = root.querySelector("#pil-passes");
  const bleSel = root.querySelector("#pil-ble");
  const passive = root.querySelector("#pil-passive");
  const counts = root.querySelector("#pil-counts");
  const confirmInput = root.querySelector("#pil-confirm");
  const clearBtn = root.querySelector("#pil-clear");
  const scopeSel = root.querySelector("#pil-scope");
  let cfgTouched = false;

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

  fillCfg(ctx.deviceState());

  // Tant que l'utilisateur n'a rien modifié, le formulaire suit l'état connu du module.
  root.querySelectorAll("#pil-interval, #pil-passes, #pil-ble, #pil-passive")
    .forEach((el) => el.addEventListener("change", () => { cfgTouched = true; syncPresets(); }));
  syncPresets();

  /* ------------------------------ actions ------------------------------ */
  root.querySelectorAll("[data-cmd]").forEach((b) => b.addEventListener("click", () => {
    const cmd = b.dataset.cmd;
    if (cmd === "config") return ctx.runCmd(b, cmd, readCfg());
    if (cmd === "interval") {
      const v = iv.value.trim();
      if (v === "") return toast({ title: "Intervalle manquant", kind: "warn" });
      return ctx.runCmd(b, cmd, { s: Number(v) });
    }
    return ctx.runCmd(b, cmd);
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
    ctx.runCmd(b, "config", {
      s: p.interval, wifi_passes: p.wifi_passes, ble_ms: p.ble_ms, passive_only: p.passive_only,
    });
  }));

  /* ------------------------------- purge ------------------------------- */
  function renderCounts() {
    const c = ctx.state.summary?.counts;
    counts.textContent = c
      ? `${num(c.wifi)} Wi-Fi · ${num(c.ble)} BLE · ${num(c.sessions)} sessions · ${num(c.obs)} observations`
      : "—";
  }

  confirmInput.addEventListener("input", () => {
    clearBtn.disabled = confirmInput.value.trim().toUpperCase() !== "EFFACER";
  });

  clearBtn.addEventListener("click", async () => {
    const scope = scopeSel.value;
    if (confirmInput.value.trim().toUpperCase() !== "EFFACER") return;
    clearBtn.disabled = true;
    clearBtn.textContent = "Purge…";
    try {
      const res = await clearData(scope, "EFFACER");
      const total = Object.values(res.deleted || {}).reduce((a, b) => a + b, 0);
      toast({ title: "Données purgées", sub: `${num(total)} ligne(s) supprimée(s)`, kind: "ok" });
      if (scope !== "captures") ctx.journal.reload();
      else ctx.journal.forget();
      confirmInput.value = "";
      ctx.app.refresh?.();
    } catch (e) {
      toast({ title: "Purge refusée", sub: e.message, kind: "bad" });
    } finally {
      clearBtn.textContent = "Purger";
      clearBtn.disabled = confirmInput.value.trim().toUpperCase() !== "EFFACER";
    }
  });

  const offs = [
    ctx.on("summary", renderCounts),
    ctx.on("summary", () => { if (!cfgTouched) fillCfg(ctx.deviceState()); }),
    ctx.on("config", (p) => fillCfg(p)),
  ];

  renderCounts();

  return () => { offs.forEach((off) => off()); };
}
