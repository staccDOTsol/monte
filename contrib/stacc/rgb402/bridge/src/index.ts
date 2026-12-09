import { serve } from "@hono/node-server";
import { createApp } from "./core/api/app.js";
import { Bridge } from "./core/bridge.js";
import { createLogger, errMsg } from "./core/log.js";
import { buildStandaloneContext } from "./standalone/context.js";
import { loadSettings } from "./standalone/env.js";
import { createKeyProvider } from "./standalone/keys.js";

/** Standalone entry point: env -> keys (TEE) -> context -> bridge -> HTTP. */
async function main(): Promise<void> {
  const settings = loadSettings();
  const log = createLogger("bridge", settings.logLevel);
  const keys = await createKeyProvider({ socketPath: settings.dstackSocket, simulatorEndpoint: settings.dstackSimulatorEndpoint, devSeed: settings.devSeed, log });
  const ctx = await buildStandaloneContext(settings, keys, log);
  const bridge = new Bridge(ctx);
  await bridge.init();
  const app = createApp(bridge);
  const server = serve({ fetch: app.fetch, port: settings.port, hostname: settings.host }, (i) => log.info("listening", { port: i.port, host: settings.host }));
  bridge.start();

  let stopping = false;
  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    log.info("shutting down", { signal });
    server.close();
    await bridge.stop().catch((e) => log.error("stop failed", { err: errMsg(e) }));
    ctx.store.close();
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

main().catch((e) => {
  process.stderr.write(`fatal: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}\n`);
  process.exit(1);
});

