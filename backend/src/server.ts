import { fileURLToPath } from "node:url";
import { createApp } from "./app.js";
import { openDb } from "./db.js";
import { startFeed } from "./feed.js";

const dbPath = process.env.DB_PATH ?? fileURLToPath(new URL("../../data/aviator.db", import.meta.url));
const port = Number(process.env.PORT ?? 4000);
// Localhost only: the app has no login, so it should not be reachable from the network.
const host = process.env.HOST ?? "127.0.0.1";

const app = createApp(openDb(dbPath));

if (process.env.FEED_URL) {
  startFeed(
    {
      url: process.env.FEED_URL,
      key: process.env.FEED_KEY,
      seconds: Math.max(Number(process.env.FEED_SECONDS) || 10, 2),
      newestFirst: process.env.FEED_NEWEST_FIRST === "true",
    },
    app.locals.ingest,
    app.locals.feed,
  );
}

app.listen(port, host, () => {
  console.log(`Aviator Insight running on http://localhost:${port}`);
});
