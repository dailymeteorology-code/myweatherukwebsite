# MyWeatherUK

The code of [myweatheruk.com](https://myweatheruk.com): the website, its server, and the weather models it makes itself.

- **The site** is a React app (`src/`), built with Vite.
- **The server** is one Node process (`server/`). It answers the pages and the iPhone app, keeps the site's records, and
  starts the Python that reads and draws the weather models.
- **The models** are in `tools/`. Some run on the server, some in GitHub Actions (below).

Every version is listed in [VERSIONS.md](VERSIONS.md).

## Running it

Node 22 or newer. The model data also needs Python 3.11 or newer with `deploy/oracle/requirements.txt`.

```bash
npm install
npm run build
npm start           # http://localhost:8787
npm run dev         # or: the server and the pages with hot reload, http://localhost:5173
npm test
```

The site starts without any setting. The first start makes an admin account and prints its email and password in the
log: set `ADMIN_EMAIL` and `ADMIN_PASSWORD` first to choose your own. Every setting is explained in
[.env.example](.env.example): copy it to `.env`.

The live site runs on a small server in the cloud: [deploy/oracle/README.md](deploy/oracle/README.md) has how it is set up
and how a push to `main` reaches it.

## What is where

```
src/
  pages/            a file for each page
  components/       their parts: location/, radar/, modeldata/, tcm/, warnings/, studio/ ...
  lib/              what they share: the forecast's hours and words, the risk levels, the translations (i18n/)
  api/mwuk.js       the site's client: records, signing in, uploads
server/
  index.js          starts everything and mounts the routes
  db.js             the site's records (server/data/db.json); entityAccess.js says who may read and change what
  auth.js           accounts; socialAuth.js: signing in with Apple and Google; email.js: outgoing email
  modelData.js      the models' maps; mdWorkers.js: the Python workers that make them
  locationWeather.js  the forecast for a place
  tcmNova.js, tcmFrost.js, tcmV3.js   the storm and snow models' runs
  lightning/, aiw/  the lightning record and the AI lightning warnings
  functions/        the Met Office's weather warnings
  notify/           notifications
  status.js         the status page
  schemas/          what each kind of record holds
tools/
  modeldata/        reads the weather models and makes the maps, the place forecasts, MWUK and MWUK SHORT
  tcm-nova/         TCM NOVA, the thunderstorm model
  tcm-frost/        MWUK FROST, the snow model
  tcm-v3/, tcm-v5/  the earlier storm models
  i18n/             the translations' tools
deploy/oracle/      the live server
```

## The site's own models

| Model | What it is | Where it runs |
|---|---|---|
| TCM NOVA | thunderstorms and lightning, Europe and North Africa | GitHub Actions; its nightly calibration on the server |
| Hyper-Short | the next hours of storms, from radar, lightning and the newest UKV | GitHub Actions |
| MWUK FROST | snow, the UK and Europe | GitHub Actions |
| MWUK, MWUK SHORT | the site's blend of the models, corrected with what the stations measure | the server |
| Long Range | the weeks and months ahead | the server |
| TCM V3 | the first storm model | GitHub Actions |

What the models start from is open data: the Met Office (UKV, Global, radar, observations and warnings), ECMWF, NOAA,
DWD, Météo-France, MET Norway, Environment Canada, EUMETNET's radar composite, Blitzortung.org's lightning, the
Environment Agency, and OpenStreetMap, Ordnance Survey and GeoNames for places. The pages name the source of what they show.

## Accounts and email

- Passwords are hashed with a salt of their own. A new account is confirmed by a six-figure code by email.
- Sign in with Google needs `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `SITE_URL`.
- Email goes out over SMTP (`SMTP_*`). Without it nothing is sent, and a code or link is printed in the server's log instead.
- `AUTO_LOGIN` signs the owner in on the machine that runs the server. It never applies to visitors, and it is off on the
  live server: set `AUTO_LOGIN=false` on any server others can reach.

## Backups

What cannot be made again is `server/data/db.json`, `server/uploads/` and `.env`. The server copies them to
`backups/` when it starts and once a day, and keeps the last 20.

```bash
npm run backup            # one now
npm run backup:list       # what there is
node server/backup.js restore <its name>
```

A restore first keeps a copy of what it replaces. Start the server again afterwards.

## Changing it

- Each change gets a version: `node scripts/version.mjs patch "What changed"` (or `minor` for a new page, model or
  redesign), then commit, `node scripts/version.mjs tag`, and push `main` and that tag.
- A push to `main` reaches the live site within about ten minutes. It restarts the site when the server, its Python or
  the version changed.
- Words that visitors read are translated: Spanish, Polish, Chinese, French and German in `src/lib/i18n/strings/`.
- `npm test` runs the server's tests. The models' tests are beside them in `tools/`.

More: [AI lightning warnings](docs/AI-LIGHTNING-WARNINGS.md), [Weather Scenarios](docs/WEATHER-SCENARIOS.md),
[TCM NOVA](tools/tcm-nova/README.md) and [its calibration](tools/tcm-nova/CALIBRATION.md),
[MWUK FROST](tools/tcm-frost/ENGINE.md).
