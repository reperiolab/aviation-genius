# Aviation Genius (prototype)

Phone-first web app on US DOT airline data.

- `site/index.html`: the whole app. T-100 International 2025 and August 2026 fare percentiles are embedded.
- `worker/index.js`: serves the app and saves access answers, anonymous usage events and feedback.
- `wrangler.jsonc`: Cloudflare Worker and D1 settings (database `aviation-genius-access`).
- `pipeline/`: pulls DB1C Market files straight from the DOT server and builds monthly summary tables.
  - `releases.csv`: the months and DOT release dates to load. Add a line when DOT publishes a new month.
  - `db1c_month.py`: one month in, SQL files out.
  - `schema.sql`: the summary tables.
- `.github/workflows/db1c.yml`: runs the pipeline and loads the result into D1. Needs two repository
  secrets: `CLOUDFLARE_API_TOKEN` (D1 edit) and `CLOUDFLARE_ACCOUNT_ID`.

Data: US DOT Bureau of Transportation Statistics. DB1C is a 40% sample of domestic tickets.
