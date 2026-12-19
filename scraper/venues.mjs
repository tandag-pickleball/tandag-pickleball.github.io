// One entry per venue: who it is, how to open its booking grid, how to pick a
// date, and how to read the grid. Each `parse` takes tokens from lib.tokens()
// and returns { courts, listed: [hours], open: { court: [hours] } }.
// Hours: 9 = 9 AM, 13 = 1 PM, 24 = 12 AM, 25 = 1 AM.
import { hour, rowMajor, settle, clickDate, BeyondError } from './lib.mjs';

const TIME_HEADER = /^(\d{1,2}):00 (AM|PM)$/i;
const SLOT_DASH = /^(\d{1,2})\s?(AM|PM)\s?-\s?\d{1,2}\s?(AM|PM)$/i; // 9AM-10AM, 9am-10am

// Pickle Mill: header row of times, then each court's label followed by one
// "Open" / "Reserved" button per hour.
function parsePickleMill(T) {
  // Text next to each other can arrive merged ("Court 9:00 AM 10:00 AM ... Court 1"),
  // so pull times and court names out of the running text in order.
  const items = [];
  for (const t of T) {
    if (t.role === 'button') { items.push({ btn: t }); continue; }
    for (const m of t.value.matchAll(/(\d{1,2}):00 (AM|PM)\b(?!\s*[–-])|\b(Court \d+|Championship Court)\b(?!:|\s*[–-]|\s*\d)/gi)) {
      if (m[3]) items.push({ court: m[3] });
      else items.push({ h: hour(m[1], m[2]) });
    }
  }
  const first = items.findIndex((x) => x.court);
  const listed = [...new Set(items.slice(0, first < 0 ? 0 : first).filter((x) => x.h != null).map((x) => x.h))];
  const courts = [];
  const open = {};
  for (let k = first < 0 ? items.length : first; k < items.length; k++) {
    const c = items[k].court;
    if (!c || open[c]) continue;
    courts.push(c);
    open[c] = [];
    let n = 0;
    for (let j = k + 1; j < items.length && n < listed.length && !items[j].court; j++) {
      const b = items[j].btn;
      if (!b || !/^(Open|Reserved|Selected|Booked|Pending|Closed|Blocked)\b/i.test(b.value)) continue;
      if (/^(Open|Selected)\b/i.test(b.value) && !b.disabled) open[c].push(listed[n]);
      n++;
    }
  }
  return { courts, listed, open };
}

// Riverside: every slot button says it all, e.g. "Court 1, 4 PM to 5 PM, booked ...".
// Only the court, hour and open/booked word are kept (booker names are ignored).
function parseRiverside(T) {
  const courts = [];
  const open = {};
  const listed = new Set();
  for (const t of T) {
    if (t.role !== 'button') continue;
    const m = t.value.match(/^(Court \d+), (\d{1,2})(?::\d\d)? (AM|PM) to [^,]+, (\w+)/i);
    if (!m) continue;
    const c = m[1];
    if (!open[c]) { courts.push(c); open[c] = []; }
    const h = hour(m[2], m[3]);
    listed.add(h);
    if (m[4].toLowerCase() === 'open') open[c].push(h);
  }
  return { courts, listed: [...listed].sort((a, b) => a - b), open };
}

// Olympus (BookKing): table with court column headers, a time row header per
// hour, and one cell per court reading "Available ₱300" or something else.
function parseOlympus(T) {
  const courts = T.filter((t) => t.role === 'columnheader' && /^Court/i.test(t.value)).map((t) => t.value);
  const open = Object.fromEntries(courts.map((c) => [c, []]));
  const listed = [];
  let h = null;
  let i = 0;
  for (const t of T) {
    if (t.role === 'rowheader') {
      const m = t.value.match(/^(\d{1,2}):\d\d\s*(AM|PM)/i);
      h = m ? hour(m[1], m[2]) : null;
      i = 0;
      if (h != null) listed.push(h);
    } else if (t.role === 'cell' && h != null && i < courts.length) {
      if (/^Available/i.test(t.value)) open[courts[i]].push(h);
      i++;
    }
  }
  return { courts, listed, open };
}

// Court names can arrive run together ("Court 1 Court 2 Court 3 (OUTDOOR)"),
// so find every "Court N" / "Court N (…)" inside non-button text.
function courtNames(T) {
  const out = [];
  for (const t of T) {
    if (t.role === 'button') continue;
    for (const m of t.value.matchAll(/\bCourt (?:\d+|[A-Z])\b(?: \([^)]*\))?(?!\s*[–-]|\s*\d|:)/g)) {
      if (!out.includes(m[0])) out.push(m[0]);
    }
  }
  return out;
}

// DinkVille and the shared template (Smash Point, Smash Zone, Paddle Place):
// court labels, then slot buttons "9AM-10AM" row by row; disabled = taken.
function parseDashGrid(courtRe) {
  return (T) => {
    let courts = courtNames(T).filter((c) => courtRe.test(c));
    if (!courts.length) courts = ['Court 1'];
    const slots = [];
    for (const t of T) {
      if (t.role !== 'button') continue;
      const m = t.value.match(SLOT_DASH);
      if (m) slots.push({ h: hour(m[1], m[2]), open: !t.disabled });
    }
    return rowMajor(courts, slots);
  };
}

// Dink Zone (SociaPlay): "Main Court, 9–10AM, available", "Main Court, 11AM–12PM, booked".
function parseSociaPlay(T) {
  const courts = [];
  const open = {};
  const listed = new Set();
  for (const t of T) {
    if (t.role !== 'button') continue;
    const m = t.value.match(/^(.+?), (\d{1,2})(AM|PM)?\s?[–-]\s?(\d{1,2})(AM|PM), (.+)$/i);
    if (!m) continue;
    const c = m[1];
    const ap = m[3] || (Number(m[4]) === 12 && Number(m[2]) === 11 ? 'AM' : m[5]);
    const h = hour(m[2], ap);
    if (!open[c]) { courts.push(c); open[c] = []; }
    listed.add(h);
    if (/^available/i.test(m[6])) open[c].push(h);
  }
  return { courts, listed: [...listed].sort((a, b) => a - b), open };
}

// Backyard (Base44): time label "3 PM – 4 PM", then one button per court
// reading "Vacant ..." when free.
function parseBackyard(T) {
  const courts = courtNames(T).filter((c) => /^Court \d+$/.test(c));
  const slots = [];
  let h = null;
  for (const t of T) {
    const m = t.role !== 'button' && t.value.match(/^(\d{1,2})\s?(AM|PM)\s?[–-]/i);
    if (m) { h = hour(m[1], m[2]); continue; }
    if (t.role === 'button' && h != null && /^(Vacant|Selected|Pending|Booked|N\/A)\b/i.test(t.value)) {
      slots.push({ h, open: /^(Vacant|Selected)\b/i.test(t.value) });
    }
  }
  return rowMajor(courts.length ? courts : ['Court 1'], slots);
}

const waitSlots = (re) => async (page) => {
  await page.getByRole('button', { name: re }).first().waitFor({ timeout: 20000 });
  await settle(page);
};

// SurSur Pickle Hub (River Dinks, Roadside Paddles): one button per court and hour,
// named "PINAASA at 10:00 PM - 11:00 PM: Vacant" (or Booked, Pending, Open play, Closed).
function parseSurSur(T) {
  const courts = [];
  const open = {};
  const listed = new Set();
  for (const t of T) {
    if (t.role !== 'button') continue;
    const m = t.value.match(/^(.+?) at (\d{1,2}):\d\d\s?(AM|PM)\s?-\s?\d{1,2}:\d\d\s?(AM|PM): (.+)$/i);
    if (!m) continue;
    const c = m[1].trim();
    if (!open[c]) { open[c] = []; courts.push(c); }
    const h = hour(m[2], m[3]);
    listed.add(h);
    if (/^vacant$/i.test(m[5].trim()) && !t.disabled) open[c].push(h);
  }
  return { courts, listed: [...listed].sort((a, b) => a - b), open };
}

// SurSur's date strip shows "Sat 19" (no month) a week at a time, with a "Next week" arrow.
async function pickSurSur(page, d) {
  const re = new RegExp(`^${d.dow}\\W*${d.day}$`, 'i');
  for (let i = 0; i < 8; i++) {
    const b = page.getByRole('button', { name: re });
    if (await b.count() && !(await b.first().isDisabled())) {
      await b.first().click({ timeout: 8000 });
      await settle(page);
      return;
    }
    const next = page.getByRole('button', { name: /^next week$/i });
    if (!(await next.count()) || (await next.first().isDisabled())) break;
    await next.first().click({ timeout: 5000 });
    await settle(page, 900);
  }
  throw new BeyondError(`date ${d.iso} not offered yet`);
}

export const VENUES = [
  {
    id: 'pm', name: 'Pickle Mill', loc: 'Tandag City',
    url: 'https://www.picklemill.net/book', price: '₱350/hr weekends · Championship Court ₱450',
    ready: waitSlots(/^(Open|Reserved)$/), pick: (p, d) => clickDate(p, d, ['button']), parse: parsePickleMill,
  },
  {
    id: 'rs', name: 'Riverside Pickleball', loc: 'Balilahan Rd, Brgy. Mabua, Tandag · covered',
    url: 'https://www.riversidepickleball.ph/#book', price: '₱300–350/hr',
    ready: waitSlots(/^Court \d+, /), pick: (p, d) => clickDate(p, d, ['tab', 'button']), parse: parseRiverside,
  },
  {
    id: 'ol', name: 'Olympus Pickle Atrium', loc: 'Telaje, Tandag · 2 outdoor, 3 indoor',
    url: 'https://ea.bookking.io/home/olympus-pickle-atrium', price: 'Outdoor from ₱200, indoor from ₱350',
    todayOnly: true, // its date picker isn't handled yet: only today's table is read
    ready: async (page) => {
      await page.getByRole('button', { name: 'Schedules' }).click({ timeout: 20000 });
      await page.getByRole('cell').first().waitFor({ timeout: 20000 });
      await settle(page);
    },
    pick: async () => {}, parse: parseOlympus,
  },
  {
    id: 'dv', name: 'DinkVille', loc: 'Tandag City',
    url: 'https://dinkville.net/#courts', price: '',
    probePrice: true,
    ready: waitSlots(SLOT_DASH), pick: (p, d) => clickDate(p, d, ['button']), parse: parseDashGrid(/^Court \d+$/),
  },
  {
    id: 'sp', name: 'Smash Point', loc: 'National Hwy, Rosario, Tandag',
    url: 'https://smashpointpicklecenter.vercel.app', price: '',
    probePrice: true,
    ready: waitSlots(SLOT_DASH), pick: (p, d) => clickDate(p, d, ['button']), parse: parseDashGrid(/^Court \d+( \(.+\))?$/i),
  },
  {
    id: 'sz', name: 'Smash Zone by Jerjen', loc: 'Purok Villa Julia, Rosario, Tandag',
    url: 'https://smashzone-jerjen.vercel.app', price: '',
    probePrice: true,
    ready: waitSlots(SLOT_DASH), pick: (p, d) => clickDate(p, d, ['button']), parse: parseDashGrid(/^Court \d+( \(.+\))?$/i),
  },
  {
    id: 'pp', name: 'Paddle Place', loc: 'Soong, Tago · outdoor sand court',
    url: 'https://paddleplace.vercel.app/', price: 'Paddle rental ₱30/hr',
    probePrice: true,
    ready: waitSlots(SLOT_DASH), pick: (p, d) => clickDate(p, d, ['button']), parse: parseDashGrid(/^Court \d+( \(.+\))?$/i),
  },
  {
    id: 'dz', name: 'Dink Zone', loc: 'Dayo-an · outdoor',
    url: 'https://dinkzone.sociaplay.app/', price: '₱200/hr day · ₱250 from 5 PM',
    linkOnly: true, // its site has a bot check (Cloudflare), so it isn't read automatically
    note: 'Open slots aren’t shown here. Check them on the venue’s page.',
    ready: async (page) => {
      const slot = page.getByRole('button', { name: /, \d{1,2}(AM|PM)?\s?[–-]/i }).first();
      const start = page.getByRole('button', { name: /^(Book a court|Book)$/i }).first();
      await start.or(slot).first().waitFor({ timeout: 40000 });
      if (!(await slot.isVisible().catch(() => false))) await start.click({ timeout: 10000 });
      await slot.waitFor({ timeout: 30000 });
      await settle(page);
    },
    pick: (p, d) => clickDate(p, d, ['button']), parse: parseSociaPlay,
  },
  {
    id: 'by', name: 'Backyard Pickleball', loc: 'San Agustin Sur, Tandag · outdoor',
    url: 'https://backyardpickleballtandag.base44.app/', price: '₱300/hr',
    ready: async (page) => {
      await page.getByRole('button', { name: /Book a Court$/ }).first().click({ timeout: 20000 });
      await page.getByRole('button', { name: /^(Vacant|Booked|Pending)/i }).first().waitFor({ timeout: 20000 });
      await settle(page);
    },
    pick: (p, d) => clickDate(p, d, ['button']), parse: parseBackyard,
  },
  {
    id: 'cc', name: 'Center Court', loc: 'San Agustin Sur (Dawis), Tandag · covered',
    url: 'https://centercourt-booking.vercel.app/', price: '',
    probePrice: true,
    ready: waitSlots(SLOT_DASH), pick: (p, d) => clickDate(p, d, ['button']), parse: parseDashGrid(/^Court \d+( \(.+\))?$/i),
  },
  {
    id: 'pg', name: 'Paddle Ground', loc: 'Pag-asa 1, Rosario, Tandag · outdoor',
    url: 'https://paddleground.net/', price: '₱250/hr',
    ready: waitSlots(SLOT_DASH), pick: (p, d) => clickDate(p, d, ['button']), parse: parseDashGrid(/^Court (\d+|[A-Z])$/),
  },
  // Venues without online booking: listed so players know they exist.
  { id: 'ss', name: 'Smile&Serve Pickleball', loc: 'Tandag', url: '', price: '', contact: 'Book via message' },
  { id: 'ds', name: 'D’Seaside Pickleball', loc: 'Tandag', url: '', price: '', contact: 'Book via message' },
  { id: 'tp', name: 'The Playground – Pickleball Court', loc: 'Tandag', url: '', price: '', contact: 'Book via message', note: 'Temporarily closed' },
  { id: 'edm', name: 'EDM Basketball Court', loc: 'Tandag', url: '', price: '', contact: 'No online booking' },
  { id: 'ct', name: 'Campo Tandag', loc: 'Tandag', url: '', price: '', contact: 'No online booking' },
  { id: 'so', name: 'Sideout Playground', loc: 'Tandag', url: '', price: '', contact: 'No online booking' },
  {
    id: 'rd', name: 'River Dinks', loc: 'Brgy. Quezon, Tandag',
    url: 'https://sursurpicklehub.ph/courts/river-dinks-iuyw', price: '₱250/hr',
    statusOnly: true, // only checks whether bookings are paused
    note: 'Bookings are paused for now.',
  },
  {
    id: 'rp', name: 'Roadside Paddles', loc: 'Victoria, Tago · 4 courts',
    url: 'https://sursurpicklehub.ph/courts/roadside-paddles-mac1', price: '₱100–199/hr + ₱10/hr platform fee · Paddle rental ₱50/hr',
    ready: async (page) => { await page.getByRole('button', { name: /^next week$/i }).first().waitFor({ timeout: 20000 }); await settle(page); },
    pick: pickSurSur, parse: parseSurSur,
  },
];

// Display order on the page. Notes: add `note: '…'` to any venue above.
const ORDER = ['pm', 'cc', 'rs', 'ol', 'pg', 'sp', 'sz', 'dv', 'pp', 'by', 'rd', 'rp', 'dz', 'tp', 'ss', 'ds', 'edm', 'ct', 'so'];
VENUES.sort((a, b) => ORDER.indexOf(a.id) - ORDER.indexOf(b.id));

export const parsers = { parsePickleMill, parseRiverside, parseOlympus, parseDashGrid, parseSociaPlay, parseBackyard, parseSurSur };
