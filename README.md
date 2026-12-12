# Groundload: landscape supply at one delivered price

A marketplace where landscape supply yards list bulk materials (mulch, soil, gravel, stone) and every listing shows a single delivered price: the material for the chosen quantity plus a delivery fee worked out from the route distance between the yard and the buyer's address, the truck class the load needs, and that yard's own delivery rates.

## Walkthrough

![Walkthrough of Groundload: address autocomplete, delivered prices on every listing, truck and per-mile pricing, the delivery radius, a buyer request, and the yard dashboard, rates editor, inbox and listings](docs/groundload-walkthrough.gif)

The recording follows a buyer who enters an address and sees delivered totals, opens listings priced by flat truck fees and by the mile, hits a yard's delivery radius and sends a request, then the yard manager's dashboard, a rate change previewed and saved, the inbox reply, a paused listing and the refusal to edit another yard's listing. Every person, yard and record in it is fictional test data.

## What it does

**Buyers**

- Enter a delivery address or ZIP code once (with autocomplete). It is remembered in a signed cookie, and every listing card then shows the delivered total for that address.
- Search by keyword, filter by material type, and sort by delivered price.
- Open a listing to see the breakdown: material, truck class and number of trips, distance, delivery fee and total. Changing the quantity or the address updates the truck plan and the fee straight away.
- Addresses outside a yard's delivery radius get a clear message instead of a price.
- Send a delivery request (an order request, no payment is taken) or a message to the yard, and follow replies under My requests.

**Yard managers**

- Create, edit and pause listings with photos, title, description, material type, grade, unit (cubic yard, ton or each), price per unit, minimum and maximum quantity, pickup yard address and status.
- Set delivery rates: truck classes with a box size, payload and flat fee per trip, or a per-mile rate with a minimum fee, plus a maximum delivery radius. A live preview shows what a buyer would be quoted before saving. Saved rates apply to the next quote.
- Work through delivery requests and inquiries in an inbox with the statuses new, replied and closed.

A yard manager can only touch their own yard's listings, rates and inbox. This is enforced on the server in the service layer, which both the pages and the JSON API go through.

## How the delivered price is computed

All amounts are integer cents. The engine is a set of pure functions in `src/lib/pricing/engine.ts`, shared by the server and the browser.

1. **Distance.** The route distance from the pickup yard to the delivery address, rounded to a tenth of a mile.
2. **Radius.** If that distance is beyond the yard's maximum delivery radius, there is no price, only an "outside the delivery area" message.
3. **Truck class.** Each truck class has a box volume (cubic yards) and a payload (tons). For a listing, one trip carries whatever runs out first, box or payload, rounded down to an orderable step (0.5 of a unit, or whole items). Light mulch fills the box; gravel reaches the payload first.
4. **Trips.** An order that fits one truck goes on the cheapest truck that holds it (the smallest one in per-mile mode). A larger order is split: full loads on the largest truck, and the remainder on the cheapest truck that fits it.
5. **Fee per trip.** Truck-class mode: the class's flat fee. Per-mile mode: distance times the rate, never less than the minimum fee.
6. **Total.** Price per unit times quantity, plus the fee of every trip. Half cents round up.

For instance, 8 cubic yards of mulch from a yard with a 6 cubic yard single-axle truck and a 14 cubic yard tandem goes in one tandem trip; 20 cubic yards goes as one full tandem load plus one single-axle load.

The listing page measures the distance once on the server and re-runs the engine in the browser as the quantity changes. When a request is sent, the server prices it again from the database and the signed address; the browser's figure is never trusted. The resulting breakdown is stored with the request, so later rate changes do not alter a request already sent.

## Distance providers

The app talks to one `DistanceProvider` interface (`src/lib/distance/`). Which implementation is used depends only on whether `GOOGLE_MAPS_API_KEY` is set.

**Local ZIP table (no key, the default).** A bundled table of 70 ZIP code centroids for the Austin, TX metro area, taken from the US Census Bureau 2024 Gazetteer file for ZIP Code Tabulation Areas. Distance is the straight-line distance multiplied by a road factor of 1.3, a common rule of thumb for suburban road networks. Address autocomplete searches the same table by ZIP or town name. Prices made this way are labelled "Distance: local ZIP table" in the interface.

**Google (with a key).** Distances come from the Routes API (`computeRouteMatrix`, driving, with a field mask so only distance, duration and status are billed), addresses from Places Autocomplete (New) and Place Details (New), and typed addresses without a picked suggestion from the Geocoding API. All calls are made from the server; the key never reaches the browser. Route results are cached in PostgreSQL per origin and destination pair for `ROUTE_CACHE_TTL_HOURS` (default 24), and listings whose straight-line distance already exceeds the radius are refused without a routing call. Prices are labelled "Distance: Google Maps driving distance".

To switch to Google:

1. In a Google Cloud project with billing, enable the **Routes API**, **Places API (New)** and **Geocoding API**.
2. Create an API key and restrict it to those three APIs (and, in production, to your servers' IP addresses).
3. Add `GOOGLE_MAPS_API_KEY=...` to `.env.local` for a local run, or to the host's environment in production, and restart.

Check that the cache period fits the Google Maps Platform terms that apply to your account.

## Stack

- Next.js 16 (App Router, Server Components, Server Actions) with React 19 and TypeScript
- Tailwind CSS 4
- PostgreSQL 17 through `pg`, with plain SQL migrations in `db/migrations`
- zod for input validation, sharp for photo processing, the AWS SDK S3 client for S3-compatible storage
- Vitest for tests
- `embedded-postgres` for local runs and tests, so no Docker or system PostgreSQL is needed

## Run locally

Requires Node.js 24.

```bash
npm install
npm run dev:local
```

Then open http://localhost:3215.

`npm run dev:local` starts PostgreSQL from `node_modules` (data kept in the git-ignored `.local-db/` folder), rebuilds the schema from the migrations, loads fresh seed data with dates relative to today, writes `.env.local` with a random session secret on first run, and starts Next.js on port 3215. Ctrl+C stops both. Uploaded photos go to the git-ignored `.uploads/` folder and are reset with the data.

Other commands:

| Command | What it does |
| --- | --- |
| `npm run db:local` | Starts only the seeded database and prints its connection string, for running `npm run build && npm start` against it |
| `npm run db:migrate` | Applies pending migrations to the database in `DATABASE_URL` |
| `npm run lint` | ESLint |
| `npm run typecheck` | Generates route types and runs the TypeScript compiler |

All environment variables are listed in `.env.template`.

## Seeded logins

Every seeded account uses the password `groundload-local`. In local runs the sign-in page lists them with a one-click sign-in.

| Email | Role | Notes |
| --- | --- | --- |
| buyer1@groundload.test | Buyer | Requests and messages in every status |
| buyer2@groundload.test | Buyer | |
| buyer3@groundload.test | Buyer | |
| manager1@groundload.test | Yard manager | Kestrel Ridge Stone & Soil, Round Rock: three truck classes, flat fees, 35 mi radius |
| manager2@groundload.test | Yard manager | Pecan Flats Landscape Supply, Buda: three truck classes, flat fees, 25 mi radius |
| manager3@groundload.test | Yard manager | Mesquite Draw Materials, Manor: $4.25 per mile, $85 minimum, 35 mi radius |
| manager4@groundload.test | Yard manager | Sotol Creek Garden Yard, west Austin: two light trucks, 10 mi radius |

The seed has 21 listings across nine material types (three of them paused), each with two photos, plus delivery requests and inquiries in each status.

## Tests

```bash
npm test
```

Vitest starts a throwaway PostgreSQL server for the run. The suites cover:

- the pricing engine: truck class selection by volume and payload, multi-trip splits, per-mile fees with the minimum, radius refusal at and around the limit, rounding to cents, paused listings, and rate changes
- provider selection by environment variable, the local ZIP provider, and the Google provider against a stubbed `fetch` (request shape, field mask, caching, errors)
- the services against a seeded database: a yard manager refused another yard's listing, inbox and photos; paused listings hidden from browse; the next quote using just-saved rates; requests re-priced on the server; sign-in throttling and sessions
- photo processing (metadata stripped, renditions sized), storage key checks, the signed address cookie and the cross-site check on JSON writes

## Project layout

```
db/                 migrations, migration runner, seed data and seed photos
scripts/            local stack (dev:local, db:local), migrate CLI, ZIP table and photo generators
src/app/            pages, Server Actions (actions/) and the JSON API (api/)
src/components/     UI components
src/lib/pricing/    the pricing engine and quantity rules
src/lib/distance/   distance providers and the route cache
src/lib/services/   listings, rates, quotes, requests, inquiries, with authorization checks
src/lib/storage/    local disk and S3-compatible photo storage
tests/              Vitest suites
```

## Deployment notes

A straightforward production setup is Vercel (or any Node.js host), a managed PostgreSQL database and an S3-compatible bucket for photos.

- Set `DATABASE_URL`, `APP_SECRET` (32 or more random characters) and `APP_URL` (the public https URL, which also makes cookies Secure).
- Run `npm run db:migrate` against the production database before each deploy. It skips applied migrations and takes a lock so two deploys cannot migrate at once.
- Set `STORAGE_DRIVER=s3` with `S3_BUCKET`, `S3_REGION`, `S3_PUBLIC_BASE_URL` and credentials; set `S3_ENDPOINT` for non-AWS services such as Cloudflare R2. Local disk storage is meant for development and single-server installs.
- Set `GOOGLE_MAPS_API_KEY` for real driving distances.
- The address autocomplete rate limit is kept in memory per instance; put a shared limiter in front if strict global limits are needed.
- The seed only runs from the local scripts. Yard manager accounts are created by an operator; sign-up on the site creates buyer accounts only.

## Test data

Every person, yard and record shown in the app is fictional test data. People are named "Test Buyer 1" or "Test Yard Manager 1", emails use the reserved `.test` domain, phone numbers are in the 555-01xx range, street names contain "Test", and recorded IP addresses come from the 192.0.2.0/24 documentation range. The ZIP codes and their coordinates are real, so distances are realistic. Product photos are generated procedurally by `scripts/generate-photos.py`.

## License

Proprietary. All rights reserved. See LICENSE.
