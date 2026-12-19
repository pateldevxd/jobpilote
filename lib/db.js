// IndexedDB storage (shared by the service worker and the dashboard).

const DB_NAME = 'dorkpilot';
const VERSION = 3;
let dbPromise = null;

export function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const r = indexedDB.open(DB_NAME, VERSION);
    r.onupgradeneeded = (ev) => {
      const db = r.result;
      if (ev.oldVersion < 3) {
        const applies = db.createObjectStore('applies', { keyPath: 'key' });
        applies.createIndex('status', 'status');
      }
      if (ev.oldVersion < 2) {
        const companies = db.createObjectStore('companies', { keyPath: 'key' });
        companies.createIndex('status', 'status');
      }
      if (ev.oldVersion >= 1) return;
      db.createObjectStore('imports', { keyPath: 'id', autoIncrement: true });
      const dorks = db.createObjectStore('dorks', { keyPath: 'id', autoIncrement: true });
      dorks.createIndex('status', 'status');
      dorks.createIndex('key', 'key');
      const attempts = db.createObjectStore('attempts', { keyPath: 'id', autoIncrement: true });
      attempts.createIndex('dorkId', 'dorkId');
      attempts.createIndex('ts', 'ts');
      const results = db.createObjectStore('results', { keyPath: 'urlNorm' });
      results.createIndex('enrich', 'enrich');
      results.createIndex('domain', 'domain');
      db.createObjectStore('domains', { keyPath: 'domain' });
      const logs = db.createObjectStore('logs', { keyPath: 'id', autoIncrement: true });
      logs.createIndex('ts', 'ts');
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => {
      dbPromise = null;
      const e = r.error;
      if (e && e.name === 'VersionError') {
        reject(new Error('DorkPilot was updated, but an old copy of it is still running. Open chrome://extensions and click the reload arrow on DorkPilot, then reopen this tab. Your data is kept.'));
      } else reject(e);
    };
    r.onblocked = () => console.warn('DorkPilot database upgrade waits for another open DorkPilot tab to close.');
  });
  return dbPromise;
}

export const req = (r) => new Promise((resolve, reject) => {
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
});

async function store(name, mode = 'readonly') {
  const db = await openDb();
  return db.transaction(name, mode).objectStore(name);
}

export async function get(name, key) { return req((await store(name)).get(key)); }
export async function put(name, value) { return req((await store(name, 'readwrite')).put(value)); }
export async function add(name, value) { return req((await store(name, 'readwrite')).add(value)); }
export async function del(name, key) { return req((await store(name, 'readwrite')).delete(key)); }
export async function clear(name) { return req((await store(name, 'readwrite')).clear()); }

export async function getAll(name, index, query) {
  const s = await store(name);
  return req(index ? s.index(index).getAll(query) : s.getAll(query));
}

export async function count(name, index, query) {
  const s = await store(name);
  return req(index ? s.index(index).count(query) : s.count(query));
}

export async function firstByIndex(name, index, value) {
  const s = await store(name);
  const cursor = await req(s.index(index).openCursor(IDBKeyRange.only(value)));
  return cursor ? cursor.value : null;
}

// Reads up to `limit` records of an index value, in key order.
export async function scanIndex(name, index, value, limit = 500) {
  const s = await store(name);
  return req(s.index(index).getAll(IDBKeyRange.only(value), limit));
}

// Runs fn(tx) in one transaction; resolves after commit with fn's return value.
export async function withTx(names, mode, fn) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(names, mode);
    let out;
    Promise.resolve()
      .then(() => fn(tx))
      .then((v) => { out = v; }, (e) => { try { tx.abort(); } catch { /* already done */ } reject(e); });
    tx.oncomplete = () => resolve(out);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
  });
}

// Deletes records whose index value is below `upper` (used for retention).
export async function deleteBelow(name, index, upper) {
  return withTx([name], 'readwrite', (tx) => new Promise((resolve, reject) => {
    let n = 0;
    const cur = tx.objectStore(name).index(index).openCursor(IDBKeyRange.upperBound(upper, true));
    cur.onsuccess = () => {
      const c = cur.result;
      if (!c) return resolve(n);
      c.delete();
      n++;
      c.continue();
    };
    cur.onerror = () => reject(cur.error);
  }));
}
