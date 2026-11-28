// In-memory copy of the data plus a tiny event bus.
import { getAllRecords, getSettings } from "../lib/store.js";

export const state = { records: [], settings: null };

const handlers = new Map();

export function on(event, fn) {
  if (!handlers.has(event)) handlers.set(event, new Set());
  handlers.get(event).add(fn);
  return () => handlers.get(event).delete(fn);
}

export function emit(event, detail) {
  for (const fn of [...(handlers.get(event) || [])]) {
    try { fn(detail); } catch (e) { console.error(e); }
  }
}

export async function reloadRecords() {
  state.records = await getAllRecords();
  emit("records-changed");
}

export async function reloadSettings() {
  state.settings = await getSettings();
  emit("settings-changed");
}
