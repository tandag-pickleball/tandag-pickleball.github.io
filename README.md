# Tandag court finder

A free web page that shows which pickleball courts are open in Tandag City and nearby, for any hour in the next 30 days (as far ahead as each venue takes bookings). About every 5 minutes, GitHub runs a checker that reads each venue's public booking page and updates the page. Players tap **Book** to finish on the venue's own site.

Venues covered: Pickle Mill, Riverside Pickleball, Center Court, Paddle Ground, Olympus Pickle Atrium (today only for now), DinkVille, Smash Point, Smash Zone by Jerjen, Paddle Place and Backyard Pickleball. Dink Zone is listed with a link only, because its site has a bot check. River Dinks is checked only for whether bookings are paused. Courts without online booking (Smile&Serve, D’Seaside, The Playground, EDM Basketball Court, Campo Tandag, Sideout Playground) are listed in the "Every court in Tandag" section; add their Facebook or contact links in `scraper/venues.mjs` when you have them.

## Setup (about 15 minutes, one time)

1. **Create a GitHub account** at github.com, if you don't have one.
2. **Create a new repository.** Click **+** (top right) → **New repository**. Give it a name such as `tandag-courts` and set it to **Public**. Public repos get GitHub Actions for free; a private repo would use up the free minutes in about a week. Click **Create repository**.
3. **Upload the files.** On the new repo's page, click **uploading an existing file**. Unzip this project on your computer, then drag in **everything inside the folder**: `.github`, `scraper`, `site`, `package.json`, `package-lock.json`, `.gitignore`, `README.md`. Click **Commit changes**.
   - The `.github` folder can be hidden on your computer. On a Mac, press Cmd+Shift+. in Finder to show it. On Windows, turn on View → Hidden items. If it still won't upload, create it in GitHub instead: **Add file → Create new file**, type `.github/workflows/refresh.yml` as the name, and paste in that file's contents.
4. **Turn on GitHub Pages.** Go to **Settings → Pages**. Under **Source**, choose **GitHub Actions**.
5. **Run it the first time.** Go to the **Actions** tab. If asked, click the button to enable workflows. Click **Refresh court availability** → **Run workflow**. It takes about 5–8 minutes.
6. **Open your page:** `https://YOUR-USERNAME.github.io/tandag-courts/`, also shown under Settings → Pages. Share that link.

From then on it refreshes by itself every 5 minutes.

## If a venue shows "Couldn't check this venue"

Venues sometimes change their booking page, and that venue's checker can break. The page keeps that venue's last good data, labelled with the time of the last good check, until it's fixed.

To fix it, open **Actions**, click the latest run and look at the log for that venue's line. Download the **debug** file at the bottom of the run. It holds a screenshot and the page's text outline. Send both to Claude (or a developer) with the note "fix the parser for venue X". The parsers are in `scraper/venues.mjs`; `npm test` checks them offline.

## Good to know

- **GitHub timing:** GitHub can delay scheduled runs by a few minutes at busy times.
- **Inactive repos:** GitHub pauses scheduled runs in a repo with no activity for 60 days. It emails you first. Click **Enable workflow** in the Actions tab, or make any small commit, to keep it going.
- **What's collected:** only open/booked status per court per hour. Booker names that some sites display are never stored.
- **Load on the venues:** each run loads every venue page once and clicks through 7 dates, about the same as one person checking the week.
- **Faster than 15 minutes:** run `node scraper/run.mjs` on an always-on server every few minutes and serve the `site` folder. Checking that often weighs more on the venues' sites and makes blocking more likely.
- **Olympus:** only today is read, because its date picker isn't handled yet.

## Running it on your own computer (optional)

```
npm ci
npx playwright install chromium
npm test
node scraper/run.mjs          # or: node scraper/run.mjs pm rs  (only some venues)
npx serve site                # then open the address it prints
```

## Credits

Banner photo by Laura Tang on Unsplash (https://unsplash.com/@lauratang), lettering on the ball removed.

## Usage tracking

The page can send usage counts to Umami (no cookies) or Google Analytics. It is off until `UMAMI_ID` or `GA_ID` near the end of `site/index.html` is filled in. Events tracked: `glance/opened-direct`, `glance/viewed`, `pick-day/*`, `pick-time/*`, `pick-duration/*`, `book/<venue>`; page views, referrers, devices and locations come from the analytics tool itself.
