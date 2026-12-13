'use strict';
// Small fetch helpers with timeouts, JSON-RPC, and a per-host rate limiter
// (toncenter allows ~1 request/second without an API key).

const gates = new Map();
async function gate(host, minGapMs) {
  const prev = gates.get(host) || Promise.resolve();
  let release;
  const next = new Promise((r) => (release = r));
  gates.set(host, prev.then(() => next));
  await prev;
  setTimeout(release, minGapMs);
}

const GAPS = { 'toncenter.com': 1100, 'api.coingecko.com': 1500, 'api.trongrid.io': 700, 'api.mainnet-beta.solana.com': 250 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rateLimited = (e) => e.status === 429 || /rate exceeded|too many requests|suspended/i.test(e.message);

async function request(url, opts = {}) {
  try { return await requestOnce(url, opts); }
  catch (e) {
    if (!rateLimited(e) || opts.noRetry) throw e;
    await sleep(5500); // TronGrid/Solana suspend for ~5 s after a burst
    return requestOnce(url, opts);
  }
}

async function requestOnce(url, { method = 'GET', body, headers = {}, timeout = 15000 } = {}) {
  const host = new URL(url).host;
  if (GAPS[host]) await gate(host, GAPS[host]);
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeout);
  try {
    const res = await fetch(url, {
      method,
      signal: ctl.signal,
      headers: { accept: 'application/json', ...(body && typeof body !== 'string' ? { 'content-type': 'application/json' } : {}), ...headers },
      body: body == null ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    const text = await res.text();
    let json;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    if (!res.ok) {
      const msg = json?.error?.message || json?.error || json?.message || text.slice(0, 200) || res.statusText;
      const err = new Error(`${host}: ${typeof msg === 'string' ? msg : JSON.stringify(msg)}`);
      err.status = res.status; err.body = json ?? text;
      throw err;
    }
    return json ?? text;
  } finally { clearTimeout(t); }
}

const getJson = (url, opts) => request(url, opts);
const postJson = (url, body, opts) => request(url, { ...opts, method: 'POST', body });

let rpcId = 1;
async function rpc(url, method, params = []) {
  const r = await postJson(url, { jsonrpc: '2.0', id: rpcId++, method, params });
  if (r?.error) throw new Error(r.error.message || JSON.stringify(r.error));
  return r.result;
}

module.exports = { getJson, postJson, rpc };
