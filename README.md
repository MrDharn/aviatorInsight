# Aviator Insight

Personal analytics for recorded Aviator multipliers. Backend: Node, Express, TypeScript, SQLite.
Frontend: React, TypeScript, Vite, Recharts.

**It cannot predict rounds.** It reports how often things happened in your data, and checks whether
a model does better than that on rounds it has not seen.

## Run it

Needs Node 22.13 or newer.

    npm run setup
    npm run build
    npm start

Open http://localhost:4000. To try it, upload `data/sample_synthetic.csv` in the Data tab. That file is
randomly generated, not real game results. Delete all rounds before entering your own.

While editing code, run `npm run dev` in `backend` and in `frontend` in two terminals, then open
http://localhost:5173.

`npm test` runs the backend tests.

## API

| Method | Path | Purpose |
| --- | --- | --- |
| GET / POST / DELETE | /api/rounds | List, add (`{"multipliers":["1.45"]}`), delete all |
| DELETE | /api/rounds/last | Undo the latest round |
| POST | /api/data/upload | Import CSV (`Content-Type: text/csv`) |
| GET | /api/analysis | Summary, distribution, rolling median, pattern check |
| GET | /api/outlook | Next 10 rounds |
| GET | /api/models/evaluation | Model against historical rate |
| GET | /api/models/track-record | Earlier estimates scored against results |
| GET | /api/reports/export | Download history as CSV |

## How the next 10 rounds work

For each of rounds +1 to +10, a logistic regression is trained on the oldest 70% of your latest 20,000
rounds (or all of them, if fewer) and tested on the newest 30%. It is used only if it beats the plain historical rate by a clear margin. Otherwise the
historical rate is shown. The model retrains when the data changes, so no training button is needed.

The database is `data/aviator.db`. There is no login, so the server listens on your own machine only.

## Automatic updates

Copy `.env.example` to `.env`, set `FEED_URL`, then restart. The server checks the URL and saves rounds it
has not seen. The reply must be JSON like this (`data` instead of `rounds`, or a bare list, also work):

    { "rounds": [ { "round_id": "1001", "multiplier": 1.45 } ] }

Aviator has no public results API that this app knows of. Use only a feed you are permitted to use, and do
not point it at a betting account or scrape a casino site. If your feed's format differs, change
`readFeed` in `backend/src/feed.ts`.
