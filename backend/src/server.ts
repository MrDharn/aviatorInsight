import { fileURLToPath } from "node:url";
import { createApp } from "./app.js";
import { openDb } from "./db.js";

const dbPath = process.env.DB_PATH ?? fileURLToPath(new URL("../../data/aviator.db", import.meta.url));
const port = Number(process.env.PORT ?? 4000);
// Localhost only: the app has no login, so it should not be reachable from the network.
const host = process.env.HOST ?? "127.0.0.1";

createApp(openDb(dbPath)).listen(port, host, () => {
  console.log(`Aviator Insight running on http://localhost:${port}`);
});
