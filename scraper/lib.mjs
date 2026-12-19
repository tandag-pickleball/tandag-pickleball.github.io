// Shared helpers: turn Playwright's ARIA snapshot (YAML-like text) into a flat
// list of tokens, parse times, and pick dates on each venue's page.

export function tokens(yaml) {
  const out = [];
  for (const raw of yaml.split('\n')) {
    const m = raw.match(/^\s*-\s+([a-z]+)(?:\s+"((?:[^"\\]|\\.)*)")?(.*)$/i);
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

export async function clickDate(page, d, roles = ['button', 'tab']) {
  const re = dateRe(d);
  for (const role of roles) {
    const loc = page.getByRole(role, { name: re });
    if (await loc.count()) {
      await loc.first().click({ timeout: 8000 });
      await settle(page);
      return;
    }
  }
  throw new Error(`date ${d.iso} not shown on page`);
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
