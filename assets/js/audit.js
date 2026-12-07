/* EOC — local-only egress audit. No data leaves the page through this module. */

const entries = [];
const listeners = new Set();
let seq = 0;

function snapshot() {
  return entries.map((entry) => ({ ...entry }));
}

function emit() {
  const list = snapshot();
  for (const listener of listeners) {
    try { listener(list); } catch { /* a bad listener must not break the audit */ }
  }
}

export function recordAudit(entry) {
  seq += 1;
  const item = {
    id: `audit-${seq}`,
    at: Date.now(),
    kind: 'http',
    status: 'done',
    ok: true,
    ...entry,
  };
  entries.push(item);
  emit();
  return item;
}

export function getAudit() {
  return snapshot();
}

export function subscribeAudit(listener) {
  listeners.add(listener);
  listener(snapshot());
  return () => listeners.delete(listener);
}

export function externalRequestCount() {
  return entries.reduce((sum, entry) => {
    if (entry.kind === 'http' || entry.kind === 'stun') return sum + 1;
    if (entry.kind === 'rtt') return sum + (Number(entry.count) || 1);
    return sum;
  }, 0);
}

export function localRequestCount() {
  return entries
    .filter((entry) => entry.kind === 'local')
    .reduce((sum, entry) => sum + (Number(entry.count) || 0), 0);
}
