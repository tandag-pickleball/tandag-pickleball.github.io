// Shared helpers: turn Playwright's ARIA snapshot (YAML-like text) into a flat
// list of tokens, parse times, and pick dates on each venue's page.

export function tokens(yaml) {
  const out = [];
  for (const raw of yaml.split('\n')) {
    // A line holding a colon in its name arrives wrapped in single quotes: - 'button "A: B"':
    const m = raw.match(/^\s*-\s+'?([a-z]+)(?:\s+"((?:[^"\\]|\\.)*)")?(.*)$/i);
    if (!m) continue;
    const role = m[1];
    const name = m[2] != null ? m[2].replace(/\\"/g, '"') : '';
    const rest = m[3] || '';
    let text = '';
    const t = rest.match(/:\s+(.+)$/);
    if (t) text = t[1].trim().replace(/^"(.*)"$/, '$1');
    out.push({
      role,
      name,
      text,
      value: (name || text).trim(),
      disabled: /\[disabled(=true)?\]/.test(rest),
    });
  }
  return out;
}

// 12 AM -> 24, 1 AM -> 25 (late-night slots belong to the same booking day).
export function hour(h, ap) {
  let x = Number(h) % 12;
  if (/p/i.test(ap)) x += 12;
  if (/a/i.test(ap) && x < 5) x += 24;
  return x;
}

export function manilaDays(n) {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Manila', year: 'numeric', month: 'short', day: '2-digit', weekday: 'short',
  });
  const num = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' });
  const out = [];
  for (let i = 0; i < n; i++) {
    const d = new Date(Date.now() + i * 864e5);
    const p = Object.fromEntries(fmt.formatToParts(d).map((x) => [x.type, x.value]));
    out.push({ iso: num.format(d), dow: p.weekday, day: Number(p.day), mon: p.month, index: i });
  }
  return out;
}

// Matches "Sat 19 Dec", "Sat Dec 19", "Sat, Dec 19", "Today 19 Dec", "Dec 19 Today".
export function dateRe(d) {
  return new RegExp(`\\b${d.day}\\W+${d.mon}\\b|\\b${d.mon}\\W+${d.day}\\b`, 'i');
}

export async function settle(page, ms = 1200) {
  await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(ms);
}

export class BeyondError extends Error {}

// Pages a venue's date strip forward: a "Next" button if it has one, otherwise the
// arrow button that sits right after the last date in the strip.
async function nextDates(page) {
  const named = page.getByRole('button', { name: /^next( week)?$/i });
  if (await named.count()) {
    const b = named.first();
    if (await b.isDisabled().catch(() => false)) return false;
    await b.click({ timeout: 5000 });
    return true;
  }
  return page.evaluate(() => {
    const isDate = (t) => /\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun)/i.test(t) && /\d/.test(t);
    const dates = [...document.querySelectorAll('button,[role=tab]')].filter((b) => isDate(b.textContent.replace(/\s+/g, ' ')));
    if (!dates.length) return false;
    let el = dates[dates.length - 1];
    for (let i = 0; i < 4 && el; i++) {
      let sib = el.nextElementSibling;
      while (sib && !(sib.matches('button') || sib.querySelector('button'))) sib = sib.nextElementSibling;
      if (sib) {
        const b = sib.matches('button') ? sib : sib.querySelector('button');
        if (b.disabled || isDate(b.textContent)) return false;
        b.click();
        return true;
      }
      el = el.parentElement;
    }
    return false;
  });
}

export async function clickDate(page, d, roles = ['button', 'tab']) {
  const re = dateRe(d);
  for (let attempt = 0; attempt < 8; attempt++) {
    for (const role of roles) {
      const loc = page.getByRole(role, { name: re });
      if (await loc.count()) {
        await loc.first().click({ timeout: 8000 });
        await settle(page);
        return;
      }
    }
    if (!(await nextDates(page))) break;
    await settle(page, 900);
  }
  throw new BeyondError(`date ${d.iso} not offered yet`);
}

export async function snap(page) {
  return page.locator('body').ariaSnapshot({ timeout: 15000 });
}

// Assigns slot buttons listed row by row (one per court per hour) to courts.
export function rowMajor(courts, slots) {
  const open = Object.fromEntries(courts.map((c) => [c, []]));
  const listed = new Set();
  slots.forEach((s, i) => {
    const c = courts[i % courts.length];
    listed.add(s.h);
    if (s.open) open[c].push(s.h);
  });
  return { courts, listed: [...listed].sort((a, b) => a - b), open };
}

// Reads a venue's hourly rate by selecting one open slot (no booking is made),
// noting the new peso amount that appears in the selection summary, then unselecting.
// Tries one daytime slot and one from 5 PM on, since many venues charge more at night.
export async function probeRates(page) {
  const amounts = async () => new Set(((await page.locator('body').innerText().catch(() => '')).match(/₱\s?[\d,]+/g) || []).map((x) => Number(x.replace(/[^\d]/g, ''))));
  const slots = page.getByRole('button', { name: /^(\d{1,2})\s?(AM|PM)\s?-\s?\d{1,2}\s?(AM|PM)$/i });
  const n = await slots.count();
  const picks = {};
  for (let i = 0; i < n; i++) {
    const b = slots.nth(i);
    if (await b.isDisabled().catch(() => true)) continue;
    const m = ((await b.getAttribute('aria-label')) || (await b.innerText())).match(/^(\d{1,2})\s?(AM|PM)/i);
    if (!m) continue;
    const h = hour(m[1], m[2]);
    const key = h >= 17 ? 'evening' : 'day';
    if (picks[key] == null) picks[key] = i;
    if (picks.day != null && picks.evening != null) break;
  }
  const rates = {};
  for (const [key, i] of Object.entries(picks)) {
    try {
      const before = await amounts();
      await slots.nth(i).click({ timeout: 5000 });
      await page.waitForTimeout(700);
      const after = [...(await amounts())].filter((a) => !before.has(a) && a >= 50 && a <= 5000);
      await slots.nth(i).click({ timeout: 5000 }).catch(() => {});
      await page.waitForTimeout(400);
      if (after.length) rates[key] = Math.min(...after);
    } catch {}
  }
  return rates;
}
