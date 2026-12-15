import { createApp, type PelenlothApp } from "./app.ts";

const DEV_SERVER_STATE_KEY = Symbol.for("pelen.demo.devServer");

interface DevServerState {
  generation: number;
  instancePromise: Promise<PelenlothApp> | undefined;
  activeClose: (() => void) | undefined;
  exitHookRegistered: boolean;
}

const globalState = globalThis as typeof globalThis & {
  [key: symbol]: DevServerState | undefined;
};

function getDevServerState(): DevServerState {
  const existing = globalState[DEV_SERVER_STATE_KEY];
  if (existing) return existing;
  const created: DevServerState = {
    generation: 0,
    instancePromise: undefined,
    activeClose: undefined,
    exitHookRegistered: false,
  };
  globalState[DEV_SERVER_STATE_KEY] = created;
  return created;
}

function closeActive(state: DevServerState): void {
  state.generation += 1;
  const close = state.activeClose;
  state.activeClose = undefined;
  state.instancePromise = undefined;
  close?.();
}

const state = getDevServerState();
closeActive(state);
const moduleGeneration = state.generation;

if (!state.exitHookRegistered) {
  state.exitHookRegistered = true;
  process.once("exit", () => {
    state.exitHookRegistered = false;
    closeActive(state);
  });
}

import.meta.hot?.dispose(() => {
  if (state.generation === moduleGeneration) {
    closeActive(state);
  }
});

function getInstance(): Promise<PelenlothApp> {
  if (state.instancePromise) {
    return state.instancePromise;
  }
  const generation = state.generation;
  const pending = createApp(process.env)
    .then((instance) => {
      if (state.generation !== generation) {
        instance.close();
        throw new Error("Dev server instance closed before initialization completed.");
      }
      state.activeClose = instance.close;
      return instance;
    })
    .catch((error: unknown) => {
      if (state.instancePromise === pending) {
        state.instancePromise = undefined;
      }
      throw error;
    });
  state.instancePromise = pending;
  return pending;
}

// Entry for @hono/vite-dev-server (`dev` script); handles /api/* only. vite.config.ts loads .env into process.env.
export default {
  async fetch(request: Request) {
    const { app } = await getInstance();
    return app.fetch(request);
  },
};
