import { S, enc } from './state.js';
import { splitSqlStatements } from './sql-utils.js';
import { renderSide } from './nav.js';

export async function api(path, body) {
  const opt = body === undefined ? {} : {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-JSADMIN': '1' },
    body: JSON.stringify(body),
  };
  // Only time out reads: a timed-out write may still commit on the server.
  if (body === undefined) opt.signal = AbortSignal.timeout(30000);
  const r = await fetch('/jsadmin/api/' + path, opt);
  const j = await r.json().catch(() => null);
  if (r.status === 401) {
    S.auth.authenticated = false;
    S.auth.checked = true;
    if (!path.startsWith('auth/')) {
      window.dispatchEvent(new CustomEvent('jsadmin:unauthorized'));
    }
    const err = new Error(j?.error || 'Unauthorized');
    err.status = 401;
    throw err;
  }
  if (!r.ok) throw new Error(j?.error || r.statusText || ('HTTP '+r.status));
  if (j === null) throw new Error('Invalid JSON response');
  return j;
}

export const authStatus = () => api('auth/status');
export const authLogin = (username, password) => api('auth/login', { username, password });
export const authLogout = () => api('auth/logout', {});
export const authChangePassword = (currentPassword, newPassword, username) => api('auth/password', { currentPassword, newPassword, username });

export const runSql = (sql, db = S.db, maxRows) => api('sql', { db, sql, maxRows });

export async function runSqlMulti(sql, db = S.db, maxRows) {
  const parts = splitSqlStatements(sql);
  if (parts.length === 1) return runSql(parts[0], db, maxRows);
  const results = [];
  let totalMs = 0;
  for (const p of parts) {
    const r = await runSql(p, db, maxRows);
    results.push(...r.results);
    totalMs += r.ms;
  }
  return { results, ms: totalMs };
}

export async function loadDbs() {
  S.dbs = await api('databases');
}

export async function reloadTables() {
  const db = S.db;
  if (!db) return;
  const tables = await api('tables?db=' + enc(db));
  if (S.db !== db || !S.auth.authenticated) return;
  S.tables = tables;
  S.schema = null;
  renderSide();
}

const schemaRequests = new Map();
export async function getSchema() {
  const db = S.db;
  if (!db) return null;
  if (S.schema?.db === db) return S.schema;
  if (!schemaRequests.has(db)) {
    const promise = api('schema?db=' + enc(db)).then(data => ({...data,db})).finally(()=>schemaRequests.delete(db));
    schemaRequests.set(db,promise);
  }
  const schema = await schemaRequests.get(db);
  if (S.db === db && S.auth.authenticated) S.schema = schema;
  return schema;
}

export const blobUrlFor = (key) => (col) => (
  `/jsadmin/api/blob?db=${enc(S.db)}&table=${enc(S.table)}&column=${enc(col)}&key=${enc(JSON.stringify(key))}`
);