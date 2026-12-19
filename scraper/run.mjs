// Visits every venue's public booking page, reads the slot grid for the next
// 7 days and writes site/availability.json for the court finder page.
// Usage: node scraper/run.mjs            (all venues)
//        node scraper/run.mjs pm rs      (only these venue ids, for testing)
import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import { VENUES } from './venues.mjs';
import { manilaDays, settle, snap, tokens, BeyondError, probeRates } from './lib.mjs';

const DAYS = 30;
const PARALLEL = 10;
const OUT = 'site/availability.json';
const only = process.argv.slice(2);
const days = manilaDays(DAYS);
const repo = process.env.GITHUB_REPOSITORY || '';
const UA_NOTE = `TandagCourtFinder/1.0 (+https://github.com/${repo})`;

await mkdir('debug', { recursive: true });
await mkdir('site', { recursive: true });

async function previous() {
  const [owner, name] = repo.split('/');
  if (!owner) return null;
  try {
    const host = `${owner.toLowerCase()}.github.io`;
    // A repo named "<owner>.github.io" is served at the site root.
    const url = name.toLowerCase() === host ? `https://${host}/availability.json` : `https://${host}/${name}/availability.json`;
    const r = await fetch(url, { signal: AbortSignal.timeout(10000) });
    return r.ok ? await r.json() : null;
  } catch { return null; }
}

async function checkVenue(browser, v) {
  const base = { id: v.id, name: v.name, loc: v.loc, url: v.url, price: v.price, todayOnly: !!v.todayOnly, ...(v.note ? { note: v.note } : {}), ...(v.showPhoto ? { showPhoto: true } : {}) };
  if (v.contact) return { ...base, status: 'contact', how: v.contact, courts: [], days: {} };
  if (v.linkOnly) return { ...base, status: 'linkonly', checkedAt: new Date().toISOString(), courts: [], days: {} };
  const ctx = await browser.newContext({
    locale: 'en-US', timezoneId: 'Asia/Manila', viewport: { width: 1280, height: 1000 },
    userAgent: `${baseUA} ${UA_NOTE}`,
  });
  const page = await ctx.newPage();
  const started = Date.now();
  try {
    await page.goto(v.url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await settle(page, 2500);
    // The image the venue's own site sets for link previews (og:image), if any.
    const og = await page.evaluate(() => (document.querySelector('meta[property="og:image"],meta[name="og:image"],meta[name="twitter:image"],meta[property="twitter:image"]') || {}).content || '').catch(() => '');
    if (og) { try { base.ogImage = new URL(og, page.url()).href; } catch {} }

    if (v.statusOnly) {
      const body = await page.locator('body').innerText();
      const paused = /bookings? (temporarily )?paused|taking a short break/i.test(body);
      return { ...base, status: paused ? 'paused' : 'unknown', checkedAt: new Date().toISOString(), courts: [], days: {} };
    }

    await v.ready(page);
    let rates = {};
    if (v.probePrice) rates = await probeRates(page).catch(() => ({}));
    if (rates.day || rates.evening) base.rates = rates;
    const out = {};
    let courts = [];
    for (const d of days) {
      if (v.todayOnly && d.index > 0) continue;
      try {
        await v.pick(page, d);
        // Grids redraw after a date is picked: read again until slots show up.
        let yaml = '';
        let r = { courts: [], listed: [] };
        for (let attempt = 0; attempt < 4; attempt++) {
          if (attempt) await page.waitForTimeout(2500);
          yaml = await snap(page);
          r = v.parse(tokens(yaml));
          if (r.courts.length && r.listed.length) break;
        }
        if (!r.courts.length || !r.listed.length) {
          await writeFile(`debug/${v.id}-${d.iso}.yaml`, yaml);
          if (d.index === 0) console.log(`  ${v.id} page outline (start):\n` + yaml.slice(0, 1500));
          throw new Error('no slots found in grid');
        }
        courts = r.courts.length > courts.length ? r.courts : courts;
        out[d.iso] = { listed: r.listed, open: r.open };
      } catch (e) {
        if (e instanceof BeyondError) {
          // Venue's calendar doesn't reach this far: later dates won't either.
          for (const later of days.filter((x) => x.index >= d.index)) out[later.iso] = { beyond: true };
          console.log(`  ${v.id}: bookings open ${d.index} day(s) ahead`);
          break;
        }
        out[d.iso] = { error: String(e.message || e).slice(0, 200) };
        console.log(`  ${v.id} ${d.iso}: ${out[d.iso].error}`);
      }
    }
    const okDays = Object.values(out).filter((x) => !x.error && !x.beyond).length;
    console.log(`${v.id}: ${okDays} day(s) read in ${((Date.now() - started) / 1000).toFixed(0)}s`);
    return { ...base, status: okDays ? 'ok' : 'error', checkedAt: new Date().toISOString(), courts, days: out };
  } catch (e) {
    console.log(`${v.id}: FAILED ${e.message}`);
    await page.screenshot({ path: `debug/${v.id}.png`, fullPage: true }).catch(() => {});
    await snap(page).then((y) => { console.log(`  ${v.id} page outline (start):\n` + y.slice(0, 1500)); return writeFile(`debug/${v.id}.yaml`, y); }).catch(() => {});
    return { ...base, status: 'error', error: String(e.message || e).slice(0, 200), checkedAt: new Date().toISOString(), courts: [], days: {} };
  } finally {
    await ctx.close();
  }
}

// On GitHub's servers, use the Chrome that is already installed (saves a download every run).
const browser = await chromium.launch(process.env.CI ? { channel: 'chrome' } : {}).catch(() => chromium.launch());
const uaPage = await browser.newPage();
const baseUA = await uaPage.evaluate(() => navigator.userAgent);
await uaPage.close();
const list = VENUES.filter((v) => !only.length || only.includes(v.id));
const results = [];
for (let i = 0; i < list.length; i += PARALLEL) {
  results.push(...(await Promise.all(list.slice(i, i + PARALLEL).map((v) => checkVenue(browser, v)))));
}
await browser.close();

// Keep a venue's last good data (marked stale) when this run couldn't read it.
const prev = await previous();
const prevById = Object.fromEntries((prev?.venues || []).map((v) => [v.id, v]));
for (const [i, v] of results.entries()) {
  const p = prevById[v.id];
  if (v.status === 'error' && p && p.status === 'ok') {
    results[i] = { ...p, stale: true, lastError: v.error || 'could not read grid' };
  } else if (!results[i].rates && p?.rates) {
    // The rate is read by selecting a slot, which isn't always possible (e.g. fully booked),
    // so keep the last rate that was read.
    results[i].rates = p.rates;
  }
}

const data = { generatedAt: new Date().toISOString(), days: days.map((d) => d.iso), venues: results };
await writeFile(OUT, JSON.stringify(data));
const ok = results.filter((v) => v.status === 'ok' && !v.stale).length;
console.log(`\nWrote ${OUT}: ${ok}/${results.length} venues fresh.`);
