# Team Tracker

A ProTech Skills Institute (PTSI) web app for tracking where team members are traveling. People enter their trips, and the trips appear as pins on a map of the United States that you can filter by date.

**Live site:** https://stoverptsi.github.io/Team-Tracker-2000/

## What it does

- **Map:** each trip is a pin, colored per person and labeled with their initials. Hover over a pin to see who it is, the event, the location and the dates. Pins that are close together group into a numbered circle; hover over it to list everyone in the group.
- **Date filter:** pick a single date ("who's out on March 4?") or a date range. The panel next to the map lists everyone traveling in that window, sorted by name or by start date; click a row to zoom to their pin.
- **People filter:** on the Map and Trips screens, supervisors and admins can tick any combination of people, or switch to everyone or just themselves.
- **Home and office (optional):** everyone can save a home and an office address (**My addresses**, at the top of every screen) and pick one as their default location. When they have no trip in the dates shown, the map puts an outlined pin there and the panel lists them as not traveling. Admins can edit anyone's from the **Users** screen. Only the person and admins can read the full addresses; a supervisor sees the chosen default, with a home shown as the city and an approximate pin.
- **Trips:** add, edit and delete trips. Required: city, state, start date, end date. Optional: event name, street address, ZIP, notes. The app warns you when a new trip overlaps one you already entered.
- **Sharing:** trips are private to the person, their supervisor and admins unless the person shares them. In the trip form, **Share with** lets them pick teammates or everyone. Teammates see the name, event, city, dates and an approximate pin, never the street address or notes.
- **TripIt import (optional):** on the Trips screen, each person can connect their own TripIt calendar link, then choose **Add** or **Skip** for each trip found. Added trips follow later changes in TripIt (checked daily, or with **Sync now**). A trip canceled in TripIt is flagged, never deleted. Trips not yet added are visible only to that person, not to supervisors or admins.
- **Outlook invites (optional):** people can add the team's Google calendar account as a guest on a travel event in Outlook. Within about 15 minutes it becomes a trip for whoever organized the event, matched by the email they sign in with, and follows later changes and cancellation. Events without a clear US location, or that look like a trip already entered, wait on that person's Trips screen. An admin connects the calendar once, on the Users screen.
- **Roles:**

  | Role | Can see | Can change |
  |---|---|---|
  | User | Own trips, plus trips shared with them | Own trips |
  | Supervisor | Own trips plus their assigned users' trips | Own trips only |
  | Admin | Everything | All trips, all users, roles and supervisor assignments |

- **Accounts are invite-only.** Admins add users from the **Users** tab, either by setting a temporary password (the person must replace it at first sign-in) or by emailing an invite link.
- **Password rules:** at least 8 characters, with at least one lowercase letter, one uppercase letter and one number. Special characters are allowed but not required. The rules are enforced in the browser, in Supabase Auth and in the admin function.

## How it's built

| Piece | Technology |
|---|---|
| Front end | React + TypeScript + Vite, hosted on GitHub Pages |
| Map | Leaflet with OpenStreetMap tiles and leaflet.markercluster |
| Address suggestions | Geoapify autocomplete in the trip and address forms (optional; free plan, 3,000 lookups a day) |
| Address lookup | OpenStreetMap Nominatim, one lookup per saved trip or address when no suggestion was picked |
| Imported trips | Built-in list of US cities from the Census Bureau's Gazetteer (rebuild with `scripts/build-places.mjs`), plus the Census geocoder for street addresses. The free OpenStreetMap services refuse requests from Supabase's servers |
| Logins and database | Supabase (Postgres, Auth, Edge Functions) |
| Access control | Postgres row-level security, in `supabase/migrations` |

The Supabase URL and anon (publishable) key are compiled into the site. They are public by design: what each person can read or change is enforced by row-level security in the database, not by keeping these values secret. The service-role key is never used in the browser; it is only available inside the Edge Functions.

TripIt calendar links are stored in `tripit_feeds`, which no signed-in person can read through the app, including admins. Anyone with access to the Supabase project itself (its dashboard or service-role key) could still read them. A scheduled database job (`tripit-daily`) starts the daily check. The team calendar's secret address is stored the same way in `team_calendar`, and the `calendar-check` job reads it every 15 minutes. The calendar's Google account must have **Settings › Event settings › Add invitations to my calendar** set to **From everyone**.

## Setup (one time)

1. **Create the database objects.** Link the project, then push the migration and auth settings:
   ```bash
   npx supabase login
   npx supabase link --project-ref <your-project-ref>
   npx supabase db push
   npx supabase config push
   npx supabase functions deploy admin-users
   npx supabase functions deploy tripit-sync
   npx supabase functions deploy calendar-sync
   ```
   `config push` turns off public sign-up, sets the password rules and sets the site and redirect URLs from `supabase/config.jsonc`.
2. **Point the site at Supabase.** In GitHub go to **Settings › Secrets and variables › Actions › Variables** and add `SUPABASE_URL` and `SUPABASE_ANON_KEY`. Then re-run the **Deploy to GitHub Pages** workflow.
3. **Create the first admin.** In the Supabase dashboard go to **Authentication › Users › Add user › Create new user**, enter your email and a password that meets the rules, and tick **Auto Confirm User**. The first account ever created becomes the admin automatically; everyone after that starts as a User.
4. **Email (optional but recommended).** Supabase's built-in email only delivers to members of your Supabase team and only a few messages an hour. Until you add your own SMTP server (**Authentication › Emails › SMTP Settings**), use the temporary-password option to add people. "Forgot password" emails also need SMTP.
5. **Address suggestions (optional).** Create a free key at [geoapify.com](https://www.geoapify.com/), restrict it to the site's address (https://stoverptsi.github.io), and add it in GitHub as the Actions variable `GEOAPIFY_KEY`. Then re-run the deploy workflow.

## Local development

```bash
cp .env.example .env.local   # fill in your project URL and anon key
npm install
npm run dev
npm test
```

Vite can't handle a `#` anywhere in the folder path, so work from a path without one (for example `C:\dev\Team-Tracker-2000`).

## Releases

The release number is `version` in `package.json`, and the site shows it at the bottom of every screen. Everything before home and office addresses is 0.89.

## Project layout

```
src/
  App.tsx                 sign-in flow and main layout
  components/             Map, Trips, Users/Team screens, forms
  lib/                    Supabase client, dates, geocoding, password rules, US states
supabase/
  migrations/             tables, row-level security, admin functions
  functions/admin-users/  invite, create, reset-password and delete users (admin only)
  functions/tripit-sync/  read each person's TripIt calendar link and keep added trips up to date
  functions/calendar-sync/ turn events on the team's Google calendar into trips
  functions/_shared/      code used by both imports
  config.jsonc            auth settings pushed with `supabase config push`
.github/workflows/        build, test and deploy to GitHub Pages
```
