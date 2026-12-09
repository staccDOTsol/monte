/**
 * `contexts --forget` erases on the zoo, then drops the local manifest.
 * openzoo commit 6b7e1bc, 2026-09-22, mac2 ~/oz/openzoo-shim.
 * Header signing is injected; this file does not touch a wallet.
 */
export function forgetLocal(map, selector) {
  let removed = 0;
  for (const [apiBase, entries] of Object.entries(map)) {
    for (const hash of Object.keys(entries)) {
      if (selector === "all" || hash.startsWith(selector)) {
        delete entries[hash];
        removed += 1;
      }
    }
    if (Object.keys(entries).length === 0) delete map[apiBase];
  }
  return removed;
}

export async function forgetContextsRemote(selector, { map, fetchImpl, headers }) {
  const targets = [];
  for (const [apiBase, entries] of Object.entries(map)) {
    for (const [hash, entry] of Object.entries(entries)) {
      if (selector === "all" || hash.startsWith(selector)) {
        targets.push({ apiBase, hash, context_id: entry.context_id });
      }
    }
  }
  let deleted = 0;
  const failed = [];
  for (const t of targets) {
    try {
      const r = await fetchImpl(`${t.apiBase}/v1/contexts/${encodeURIComponent(t.context_id)}`, {
        method: "DELETE",
        headers,
      });
      if (r.status === 200) deleted += 1;
      else failed.push({ ...t, status: r.status, body: String(await r.text()).slice(0, 200) });
    } catch (err) {
      failed.push({ ...t, status: 0, body: String(err?.message || err) });
    }
  }
  const removed = forgetLocal(map, selector);
  return { removed, deleted, failed };
}
