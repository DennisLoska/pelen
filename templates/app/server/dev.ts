import { createApp } from "./app.ts";

// Entry for @hono/vite-dev-server (`dev` script); handles /api/* only. vite.config.ts loads .env into process.env.
export default createApp(process.env);
