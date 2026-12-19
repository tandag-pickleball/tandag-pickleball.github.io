// Offline checks of each parser against small ARIA snapshots shaped like the
// venues' real grids (as seen on Dec 19, 2026). Run: npm test
import assert from 'node:assert/strict';
import { tokens, hour, dateRe } from './lib.mjs';
import { parsers as P } from './venues.mjs';

const t = (s) => tokens(s);

assert.equal(hour(12, 'AM'), 24);
assert.equal(hour(1, 'AM'), 25);
assert.equal(hour(12, 'PM'), 12);
assert.equal(hour(9, 'am'), 9);
const re = dateRe({ day: 19, mon: 'Dec' });
for (const s of ['Sat 19 Dec', 'Sat Dec 19', 'Sat, Dec 19', 'Today 19 Dec', 'Dec 19 Today', 'TODAY Sat 19 Dec']) assert.ok(re.test(s), s);
assert.ok(!dateRe({ day: 1, mon: 'Jan' }).test('Tue 19 Jan'));

// Pickle Mill
let r = P.parsePickleMill(t(`
- text: Court
- text: "9:00 PM"
- text: "10:00 PM"
- text: Court 1
- button "Open"
- button "Reserved" [disabled]
- text: Championship Court
- button "Open"
- button "Open"
- text: Courts 1 – 5
`));
assert.deepEqual(r.courts, ['Court 1', 'Championship Court']);
assert.deepEqual(r.listed, [21, 22]);
assert.deepEqual(r.open, { 'Court 1': [21], 'Championship Court': [21, 22] });

// Pickle Mill with merged text runs
r = P.parsePickleMill(t(`
- text: Saturday, December 19 Open Selected Reserved Court 9:00 PM 10:00 PM 11:00 PM Court 1
- button "Open"
- button "Reserved" [disabled]
- button "Open"
- text: Court 2
- button "Reserved" [disabled]
- button "Open"
- button "Open"
- text: Courts 1 – 5 Weekends All day ₱350 / hr Weekdays 6:00 AM – 4:00 PM ₱300 / hr
`));
assert.deepEqual(r.listed, [21, 22, 23]);
assert.deepEqual(r.open, { 'Court 1': [21, 23], 'Court 2': [22, 23] });

// Riverside
r = P.parseRiverside(t(`
- button "Court 1, 4 PM to 5 PM, booked Some Name":
  - deletion: 4 PM
- button "Court 1, 6 PM to 7 PM, open"
- button "Court 2, 12 AM to 1 AM, open"
`));
assert.deepEqual(r.open, { 'Court 1': [18], 'Court 2': [24] });
assert.deepEqual(r.listed, [16, 18, 24]);

// Olympus
r = P.parseOlympus(t(`
- table:
  - rowgroup:
    - row "Time Court 1 (Outdoor) Court 2 (Outdoor)":
      - columnheader "Time"
      - columnheader "Court 1 (Outdoor)"
      - columnheader "Court 2 (Outdoor)"
  - rowgroup:
    - row "7:00 PM – 8:00 PM Available ₱300 Booked":
      - rowheader "7:00 PM – 8:00 PM"
      - cell "Available ₱300":
        - button "Available ₱300"
      - cell "Booked":
        - button "Booked" [disabled]
`));
assert.deepEqual(r.open, { 'Court 1 (Outdoor)': [19], 'Court 2 (Outdoor)': [] });

// Shared template (Smash Point style, 2 courts) and DinkVille
r = P.parseDashGrid(/^Court \d+( \(.+\))?$/i)(t(`
- button "Private Court"
- text: Court 1
- text: Court 3 (OUTDOOR)
- text: EVENING
- button "6PM-7PM" [disabled]:
  - deletion: 6PM-7PM
- button "6PM-7PM"
- button "7PM-8PM"
- button "7PM-8PM" [disabled]
`));
assert.deepEqual(r.courts, ['Court 1', 'Court 3 (OUTDOOR)']);
assert.deepEqual(r.open, { 'Court 1': [19], 'Court 3 (OUTDOOR)': [18] });
r = P.parseDashGrid(/^Court \d+$/)(t(`
- columnheader "Court 1"
- columnheader "Court 2"
- row "11pm-12am 11pm-12am":
  - cell "11pm-12am":
    - button "11pm-12am"
  - cell "11pm-12am":
    - button "11pm-12am" [disabled]
`));
assert.deepEqual(r.open, { 'Court 1': [23], 'Court 2': [] });

// Single court with no label (Paddle Place style)
r = P.parseDashGrid(/^Court \d+( \(.+\))?$/i)(t(`
- button "9AM-10AM"
- button "10AM-11AM" [disabled]
`));
assert.deepEqual(r.open, { 'Court 1': [9] });

// Court names run together
r = P.parseDashGrid(/^Court \d+( \(.+\))?$/i)(t(`
- text: Court 1 Court 2 Court 3 (OUTDOOR) MORNING
- button "9AM-10AM"
- button "9AM-10AM" [disabled]
- button "9AM-10AM"
`));
assert.deepEqual(r.courts, ['Court 1', 'Court 2', 'Court 3 (OUTDOOR)']);
assert.deepEqual(r.open, { 'Court 1': [9], 'Court 2': [], 'Court 3 (OUTDOOR)': [9] });
r = P.parseBackyard(t(`
- text: Vacant Selected Pending Booked N/A Court 1 Court 2 Evening 3 PM – 12 AM
- text: 3 PM – 4 PM
- button "Booked"
- button "Vacant Tap to add · ₱300"
`));
assert.deepEqual(r.open, { 'Court 1': [], 'Court 2': [15] });

// Paddle Ground (lettered court, price next to it)
r = P.parseDashGrid(/^Court (\d+|[A-Z])$/)(t(`
- paragraph: Court A ₱250/hr
- button "5am-6am"
- button "7am-8am" [disabled]
`));
assert.deepEqual(r.open, { 'Court A': [5] });

// Dink Zone
r = P.parseSociaPlay(t(`
- button "Main Court, 11AM–12PM, available"
- button "Main Court, 12–1PM, booked"
- button "Main Court, 9–10PM, available"
- button "9–10PM ₱250"
`));
assert.deepEqual(r.open, { 'Main Court': [11, 21] });
assert.deepEqual(r.listed, [11, 12, 21]);

// Backyard
r = P.parseBackyard(t(`
- text: Court 1
- text: Court 2
- text: Evening
- text: 3 PM – 12 AM
- text: 3 PM – 4 PM
- button "Vacant Tap to add · ₱300"
- button "Booked"
- text: 11 PM – 12 AM
- button "Pending"
- button "Vacant Tap to add · ₱300"
`));
assert.deepEqual(r.open, { 'Court 1': [15], 'Court 2': [23] });

console.log('All parser tests passed.');

// SurSur Pickle Hub (Roadside Paddles): quoted lines because the names hold a colon
{
  const r = P.parseSurSur(t(`
- table:
  - row "PINAASA INIWAN":
    - columnheader "PINAASA"
    - columnheader "INIWAN"
  - 'row "PINAASA at 10:00 PM - 11:00 PM: Vacant INIWAN at 10:00 PM - 11:00 PM: Booked"':
    - 'cell "PINAASA at 10:00 PM - 11:00 PM: Vacant"':
      - 'button "PINAASA at 10:00 PM - 11:00 PM: Vacant"':
        - text: 10 PM
    - 'cell "INIWAN at 10:00 PM - 11:00 PM: Booked"':
      - 'button "INIWAN at 10:00 PM - 11:00 PM: Booked"'
  - 'row "x"':
    - 'button "PINAASA at 11:00 PM - 12:00 AM: Open play"'
    - 'button "INIWAN at 11:00 PM - 12:00 AM: Vacant"'
`));
  assert.deepEqual(r.courts, ['PINAASA', 'INIWAN']);
  assert.deepEqual(r.listed, [22, 23]);
  assert.deepEqual(r.open, { PINAASA: [22], INIWAN: [23] });
}
console.log('SurSur parser ok');
