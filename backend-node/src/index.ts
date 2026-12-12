import { createApp } from "./app.js";
import { config } from "./config.js";
import { ensureSchemaAndSeed, pool } from "./db/pool.js";

async function start(): Promise<void> {
  try {
    await ensureSchemaAndSeed(pool);
    console.log("[backend-node] PostgreSQL schema verified & seeded.");
  } catch (err) {
    console.error("[backend-node] Database initialization warning:", err);
  }

  const app = createApp(pool);
  app.listen(config.port, () => {
    console.log(`[backend-node] Listening on http://localhost:${config.port}`);
  });
}

void start();
