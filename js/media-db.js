/* Отдельная база для медиа — не конфликтует с базой моделей из assets.js. */
const STORES = ['sounds', 'tracks', 'textures'];
let dbp = null;

function open() {
  if (dbp) return dbp;
  dbp = new Promise(res => {
    try {
      const rq = indexedDB.open('asphalt88_media', 1);
      rq.onupgradeneeded = () => {
        const d = rq.result;
        for (const s of STORES) if (!d.objectStoreNames.contains(s)) d.createObjectStore(s, { keyPath: 'id' });
      };
      rq.onsuccess = () => res(rq.result);
      rq.onerror = () => res(null);
      rq.onblocked = () => res(null);
    } catch (e) { res(null); }
  });
  return dbp;
}
async function tx(store, mode) {
  const db = await open();
  if (!db) return null;
  try { return db.transaction(store, mode).objectStore(store); } catch (e) { return null; }
}
export async function put(store, val) {
  const s = await tx(store, 'readwrite'); if (!s) return false;
  return new Promise(res => { try { const r = s.put(val); r.onsuccess = () => res(true); r.onerror = () => res(false); } catch (e) { res(false); } });
}
export async function get(store, id) {
  const s = await tx(store, 'readonly'); if (!s) return null;
  return new Promise(res => { try { const r = s.get(id); r.onsuccess = () => res(r.result || null); r.onerror = () => res(null); } catch (e) { res(null); } });
}
export async function all(store) {
  const s = await tx(store, 'readonly'); if (!s) return [];
  return new Promise(res => { try { const r = s.getAll(); r.onsuccess = () => res(r.result || []); r.onerror = () => res([]); } catch (e) { res([]); } });
}
export async function del(store, id) {
  const s = await tx(store, 'readwrite'); if (!s) return;
  try { s.delete(id); } catch (e) {}
}
export async function clearStore(store) {
  const s = await tx(store, 'readwrite'); if (!s) return;
  try { s.clear(); } catch (e) {}
}
