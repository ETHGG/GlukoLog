/* ==========================================================================
   GlukoLog · Speicher (IndexedDB „GlukoLogDB“, Version 1)
   Schema wird nur ERGÄNZT, nie umgebaut: Name, Version, Bereiche und Schlüssel
   bleiben, sobald es Daten gibt. Ohne IndexedDB (z. B. privater Modus) läuft
   die App im Arbeitsspeicher und sagt das deutlich.
   ========================================================================== */

import { RECORD_STORES } from './constants.js';

export const DB_NAME = 'GlukoLogDB';
export const DB_VERSION = 1;

/** Aufbau je Bereich: Schlüssel und Indizes. Nur ergänzen! */
export const SCHEMA = {
  glucose: { keyPath: 'id', indexes: ['ts'] },
  vitals: { keyPath: 'id', indexes: ['ts'] },
  medlog: { keyPath: 'id', indexes: ['ts'] },
  daily: { keyPath: 'date', indexes: [] },
  exercises: { keyPath: 'id', indexes: [] },
  machines: { keyPath: 'id', indexes: [] },
  splits: { keyPath: 'id', indexes: [] },
  sessions: { keyPath: 'id', indexes: [] },
  meta: { keyPath: 'key', indexes: [] }
};
export const ALL_STORES = [...RECORD_STORES, 'meta'];

const keyOfRec = (store, rec) => rec[SCHEMA[store].keyPath];

export const Storage = {
  db: null,
  mode: 'memory', // 'idb' | 'memory'
  mem: Object.fromEntries(ALL_STORES.map((s) => [s, new Map()])),
  onWriteError: null,

  async init() {
    try {
      this.db = await this._open();
      this.mode = 'idb';
    } catch (e) {
      console.warn('[GlukoLog] IndexedDB nicht verfügbar – nur Arbeitsspeicher:', e);
      this.mode = 'memory';
    }
    return this.mode;
  },

  _open() {
    return new Promise((resolve, reject) => {
      const idb = typeof indexedDB !== 'undefined' ? indexedDB : null;
      if (!idb) { reject(new Error('IndexedDB fehlt')); return; }
      let req;
      try { req = idb.open(DB_NAME, DB_VERSION); } catch (e) { reject(e); return; }
      const timer = setTimeout(() => reject(new Error('IndexedDB antwortet nicht')), 6000);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        const tx = e.target.transaction;
        for (const [name, def] of Object.entries(SCHEMA)) {
          const store = db.objectStoreNames.contains(name)
            ? tx.objectStore(name)
            : db.createObjectStore(name, { keyPath: def.keyPath });
          for (const ix of def.indexes) if (!store.indexNames.contains(ix)) store.createIndex(ix, ix, { unique: false });
        }
      };
      req.onsuccess = () => {
        clearTimeout(timer);
        const db = req.result;
        db.onversionchange = () => { try { db.close(); } catch (_) { /* egal */ } if (Storage.db === db) Storage.db = null; };
        resolve(db);
      };
      req.onerror = () => { clearTimeout(timer); reject(req.error || new Error('IndexedDB-Fehler')); };
      req.onblocked = () => { /* andere Registerkarte offen – wartet */ };
    });
  },

  async _tx(stores, mode, work) {
    const run = () => new Promise((resolve, reject) => {
      let tx;
      try { tx = this.db.transaction(stores, mode); } catch (e) { reject(e); return; }
      let out;
      tx.oncomplete = () => resolve(out && typeof out === 'object' && 'result' in out && 'readyState' in out ? out.result : out);
      tx.onerror = () => reject(tx.error || new Error('Transaktion fehlgeschlagen'));
      tx.onabort = () => reject(tx.error || new Error('Transaktion abgebrochen'));
      try { out = work(tx); } catch (e) { try { tx.abort(); } catch (_) { /* egal */ } reject(e); }
    });
    if (!this.db) this.db = await this._open();
    try {
      return await run();
    } catch (e) {
      if (e && (e.name === 'InvalidStateError' || e.name === 'TransactionInactiveError')) {
        this.db = await this._open();
        return run();
      }
      throw e;
    }
  },

  async getAll(store) {
    if (this.mode !== 'idb') return Array.from(this.mem[store].values()).map((x) => structuredClone(x));
    return (await this._tx(store, 'readonly', (tx) => tx.objectStore(store).getAll())) || [];
  },

  /** Datensätze mit ts in [fromTs, toTs] (über den Index – schnell auch bei 100.000 Sensorwerten). */
  async getRange(store, fromTs, toTs) {
    if (this.mode !== 'idb') return (await this.getAll(store)).filter((r) => r.ts >= fromTs && r.ts <= toTs).sort((a, b) => a.ts - b.ts);
    return (await this._tx(store, 'readonly', (tx) => tx.objectStore(store).index('ts').getAll(IDBKeyRange.bound(fromTs, toTs)))) || [];
  },

  async count(store) {
    if (this.mode !== 'idb') return this.mem[store].size;
    return this._tx(store, 'readonly', (tx) => tx.objectStore(store).count());
  },

  async put(store, rec) { return this.putMany(store, [rec]); },

  async putMany(store, recs) {
    if (!recs.length) return;
    if (this.mode !== 'idb') { for (const r of recs) this.mem[store].set(keyOfRec(store, r), structuredClone(r)); return; }
    await this._tx(store, 'readwrite', (tx) => { const s = tx.objectStore(store); for (const r of recs) s.put(r); });
  },

  async del(store, key) { return this.delMany(store, [key]); },

  async delMany(store, keys) {
    if (!keys.length) return;
    if (this.mode !== 'idb') { for (const k of keys) this.mem[store].delete(k); return; }
    await this._tx(store, 'readwrite', (tx) => { const s = tx.objectStore(store); for (const k of keys) s.delete(k); });
  },

  async getMeta(key) {
    if (this.mode !== 'idb') { const r = this.mem.meta.get(key); return r ? structuredClone(r.value) : null; }
    const rec = await this._tx('meta', 'readonly', (tx) => tx.objectStore('meta').get(key));
    return rec ? rec.value : null;
  },

  async setMeta(key, value) { return this.putMany('meta', [{ key, value }]); },

  async getAllMeta() {
    const out = {};
    for (const r of await this.getAll('meta')) out[r.key] = r.value;
    return out;
  },

  /**
   * Schreibt alles in EINER Transaktion: Bereiche aus `replace` werden vorher geleert, `add` wird ergänzt,
   * `meta` gesetzt (value null löscht den Schlüssel). Schlägt etwas fehl, bleibt der alte Stand.
   */
  async writeAll({ replace = {}, add = {}, meta = {}, clearMeta = false } = {}) {
    const stores = Array.from(new Set([...Object.keys(replace), ...Object.keys(add), 'meta']));
    if (this.mode !== 'idb') {
      for (const [n, list] of Object.entries(replace)) { this.mem[n].clear(); for (const r of list) this.mem[n].set(keyOfRec(n, r), structuredClone(r)); }
      for (const [n, list] of Object.entries(add)) for (const r of list) this.mem[n].set(keyOfRec(n, r), structuredClone(r));
      if (clearMeta) this.mem.meta.clear();
      for (const [k, v] of Object.entries(meta)) { if (v === null) this.mem.meta.delete(k); else this.mem.meta.set(k, { key: k, value: structuredClone(v) }); }
      return;
    }
    await this._tx(stores, 'readwrite', (tx) => {
      for (const [n, list] of Object.entries(replace)) { const s = tx.objectStore(n); s.clear(); for (const r of list) s.put(r); }
      for (const [n, list] of Object.entries(add)) { const s = tx.objectStore(n); for (const r of list) s.put(r); }
      const ms = tx.objectStore('meta');
      if (clearMeta) ms.clear();
      for (const [k, v] of Object.entries(meta)) { if (v === null) ms.delete(k); else ms.put({ key: k, value: v }); }
    });
  },

  /** Alles löschen (alle Bereiche, alle Meta-Schlüssel) – „Alles zurücksetzen“. */
  async clearAll() {
    await this.writeAll({ replace: Object.fromEntries(ALL_STORES.filter((s) => s !== 'meta').map((s) => [s, []])), clearMeta: true });
  },

  /** Kompletter Inhalt (für Backup und Schnappschuss). */
  async dumpAll() {
    const data = {};
    for (const s of ALL_STORES.filter((x) => x !== 'meta')) data[s] = await this.getAll(s);
    data.meta = await this.getAllMeta();
    return data;
  },

  bg(promise) {
    return Promise.resolve(promise).catch((err) => {
      console.error('[GlukoLog] Speichern fehlgeschlagen:', err);
      if (typeof this.onWriteError === 'function') this.onWriteError(err);
    });
  }
};
