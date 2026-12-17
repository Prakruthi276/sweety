/**
 * In-memory store for pending tool calls awaiting user confirmation.
 * Each entry expires after 5 minutes to prevent stale confirmations.
 *
 * Shape: Map<token, { userId, toolName, toolArgs, messages, expiresAt }>
 */

const TTL_MS = 5 * 60 * 1000; // 5 minutes

const store = new Map();

function save(token, payload) {
  store.set(token, { ...payload, expiresAt: Date.now() + TTL_MS });
}

function get(token) {
  const entry = store.get(token);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    store.delete(token);
    return null;
  }
  return entry;
}

function remove(token) {
  store.delete(token);
}

// Cleanup expired entries every 5 minutes so the Map doesn't grow unbounded
setInterval(() => {
  const now = Date.now();
  for (const [token, entry] of store.entries()) {
    if (now > entry.expiresAt) store.delete(token);
  }
}, TTL_MS);

module.exports = { save, get, remove };
