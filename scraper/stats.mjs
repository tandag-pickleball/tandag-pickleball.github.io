// Reads the site's usage numbers from Umami through its public, read-only Share URL
// and writes site/stats.json for the charts page at /stats.
// The Share URL is set in umami-share.txt (or the UMAMI_SHARE env variable).
// Runs about once an hour; in between, the last numbers are reused.
import { readFile, writeFile, mkdir } from 'node:fs/promises';

const OUT = 'site/stats.json';
const TZ = 'Asia/Manila';
const repo = process.env.GITHUB_REPOSITORY || '';
const EVERY_MIN = 55;

const share = (process.env.UMAMI_SHARE || (await readFile('umami-share.txt', 'utf8').catch(() => '')).split('\n').filter((l) => /^https?:\/\//.test(l.trim())).join('')).trim();
await mkdir('site', { recursive: true });

async function previous() {
  const [owner, name] = repo.split('/');
  if (!owner) return null;
  const host = `${owner.toLowerCase()}.github.io`;
  const url = name.toLowerCase() === host ? `https://${host}/stats.json` : `https://${host}/${name}/stats.json`;
  try { const r = await fetch(url, { signal: AbortSignal.timeout(10000) }); return r.ok ? await r.json() : null; } catch { return null; }
}

const prev = await previous();
if (!share) {
  await writeFile(OUT, JSON.stringify({ ready: false, reason: 'no-share-url' }));
  console.log('stats: no Share URL set yet');
  process.exit(0);
}
if (prev?.ready && prev.daily?.length === 30 && Date.now() - Date.parse(prev.generatedAt) < EVERY_MIN * 60e3 && !process.env.FORCE_STATS) {
  await writeFile(OUT, JSON.stringify(prev));
  console.log('stats: reusing numbers from', prev.generatedAt);
  process.exit(0);
}

// Umami Cloud redirects /share/<id> to a region path such as /analytics/us/share/<id>;
// its API lives beside it at /analytics/us/api.
const shareId = new URL(share).pathname.split('/').filter(Boolean).pop();
let API = `${new URL(share).origin}/api`;
try {
  const r = await fetch(share, { redirect: 'follow', signal: AbortSignal.timeout(15000) });
  if (r.url.includes('/share/')) API = r.url.split('/share/')[0] + '/api';
} catch {}

async function get(path, token) {
  const r = await fetch(API + path, { headers: token ? { 'x-umami-share-token': token, 'x-umami-share-context': '1', accept: 'application/json' } : { accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`${r.status} ${path}`);
  return r.json();
}

try {
  const { websiteId, token } = await get(`/share/${shareId}`);
  const W = `/websites/${websiteId}`;
  const now = Date.now(), day = 864e5;
  const range = (a, b) => `startAt=${a}&endAt=${b}`;
  const cur = range(now - 30 * day, now), before = range(now - 60 * day, now - 30 * day);
  const num = (v) => (typeof v === 'object' && v ? Number(v.value ?? 0) : Number(v ?? 0));
  const totals = async (q) => { const s = await get(`${W}/stats?${q}`, token); return { views: num(s.pageviews), visitors: num(s.visitors), visits: num(s.visits) }; };
  const metric = async (type, q = cur, limit = 15) => {
    try { const r = await get(`${W}/metrics?${q}&type=${type}&limit=${limit}`, token); return (Array.isArray(r) ? r : r.data || []).map((x) => ({ x: x.x ?? x.name ?? '', y: Number(x.y ?? x.value ?? 0) })); } catch (e) { console.log('stats:', type, e.message); return []; }
  };
  const series = async (unit, q) => { const r = await get(`${W}/pageviews?${q}&unit=${unit}&timezone=${encodeURIComponent(TZ)}`, token); return { views: r.pageviews || [], visitors: r.sessions || [] }; };

  const [now30, prev30, daily, hourly, referrer, device, browser, screen, os, country, city, events] = await Promise.all([
    totals(cur), totals(before), series('day', cur), series('hour', range(now - 28 * day, now)),
    metric('referrer'), metric('device'), metric('browser'), metric('screen'), metric('os'), metric('country'), metric('city'), metric('event', cur, 200),
  ]);

  // Busiest hour of the day and day of the week, from hourly views over 4 weeks (Manila time).
  const byHour = Array(24).fill(0), byDow = Array(7).fill(0);
  for (const p of hourly.views) {
    // Umami gives local Manila times ("2026-12-19 13:00:00") when asked with timezone;
    // a time with Z or an offset is converted to Manila here.
    const s = String(p.x).replace(' ', 'T');
    const zoned = /[zZ]|[+-]\d\d:?\d\d$/.test(s);
    const local = zoned ? new Date(Date.parse(s) + 8 * 36e5) : new Date(s + 'Z');
    byHour[local.getUTCHours()] += Number(p.y);
    byDow[local.getUTCDay()] += Number(p.y);
  }
  const ev = (prefix) => events.filter((e) => e.x.startsWith(prefix)).map((e) => ({ x: e.x.slice(prefix.length), y: e.y })).sort((a, b) => b.y - a.y);
  const one = (name) => events.find((e) => e.x === name)?.y || 0;

  const out = {
    ready: true, generatedAt: new Date().toISOString(), windowDays: 30,
    totals: now30, previous: prev30,
    // Umami leaves out days with no visits, so fill every one of the last 30 Manila days.
    daily: (() => {
      const v = Object.fromEntries(daily.views.map((p) => [String(p.x).slice(0, 10), Number(p.y)]));
      const s = Object.fromEntries(daily.visitors.map((p) => [String(p.x).slice(0, 10), Number(p.y)]));
      return [...Array(30)].map((_, i) => { const d = new Date(now + 8 * 36e5 - (29 - i) * day).toISOString().slice(0, 10); return { d, views: v[d] || 0, visitors: s[d] || 0 }; });
    })(),
    byHour, byDow,
    referrer, device, browser, os, screen, country, city,
    glance: { openedDirect: one('glance/opened-direct'), viewed: one('glance/viewed') },
    days: ev('pick-day/'), times: ev('pick-time/'), book: ev('book/'),
  };
  await writeFile(OUT, JSON.stringify(out));
  console.log('stats: wrote', OUT, JSON.stringify(out.totals), 'days', out.daily.length, 'events', events.length, 'ref', referrer.length, 'country', country.length);
} catch (e) {
  console.log('stats: could not read Umami:', e.message);
  await writeFile(OUT, JSON.stringify(prev?.ready ? { ...prev, stale: true } : { ready: false, reason: 'umami-error', detail: String(e.message).slice(0, 200) }));
}
