import { createApp, type PelenlothApp } from "./app.ts";

let instancePromise: Promise<PelenlothApp> | undefined;

function getInstance(): Promise<PelenlothApp> {
  instancePromise ??= createApp(process.env).catch((error) => {
    instancePromise = undefined;
    throw error;
  });
  return instancePromise;
}

// Entry for @hono/vite-dev-server (`dev` script); handles /api/* only. vite.config.ts loads .env into process.env.
export default {
  async fetch(request: Request) {
    const { app } = await getInstance();
    return app.fetch(request);
  },
};
