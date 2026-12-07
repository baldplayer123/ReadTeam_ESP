// État applicatif minimal + pub/sub.
const subs = new Map();

export const state = {
  summary: null,          // { broker, devices, counts }
  deviceId: localStorage.getItem("c2.device") || null,
  companies: new Map(),
  ackSeq: 0,
  stream: "idle",         // idle | open | error
};

export function on(ev, fn) {
  if (!subs.has(ev)) subs.set(ev, new Set());
  subs.get(ev).add(fn);
  return () => subs.get(ev)?.delete(fn);
}

export function emit(ev, payload) {
  subs.get(ev)?.forEach((fn) => { try { fn(payload); } catch (e) { console.error(e); } });
}

export function setSummary(s) {
  state.summary = s;
  const ids = (s.devices || []).map((d) => d.id);
  if (!ids.includes(state.deviceId)) {
    state.deviceId = ids[0] || null;
    if (state.deviceId) localStorage.setItem("c2.device", state.deviceId);
  }
  emit("summary", s);
  emit("devices", s.devices || []);
}

export function setDevice(id) {
  if (!id || id === state.deviceId) return;
  state.deviceId = id;
  localStorage.setItem("c2.device", id);
  emit("device", id);
}

export function device() {
  return (state.summary?.devices || []).find((d) => d.id === state.deviceId) || null;
}

export function setStream(v) { state.stream = v; emit("stream", v); }
