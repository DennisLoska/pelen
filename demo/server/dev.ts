import { createApp, type PelenlothApp } from "./app.ts";

let instancePromise: Promise<PelenlothApp> | undefined;
let activeClose: (() => void) | undefined;
let disposed = false;

function closeActive() {
  disposed = true;
  const close = activeClose;
  activeClose = undefined;
  instancePromise = undefined;
  close?.();
}

const onBeforeExit = () => closeActive();
const onSignal = () => closeActive();

process.once("beforeExit", onBeforeExit);
process.once("SIGINT", onSignal);
process.once("SIGTERM", onSignal);

import.meta.hot?.dispose(() => {
  process.off("beforeExit", onBeforeExit);
  process.off("SIGINT", onSignal);
  process.off("SIGTERM", onSignal);
  closeActive();
});

function getInstance(): Promise<PelenlothApp> {
  instancePromise ??= createApp(process.env)
    .then((instance) => {
      if (disposed) {
        instance.close();
      } else {
        activeClose = instance.close;
      }
      return instance;
    })
    .catch((error) => {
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
