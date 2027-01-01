// Edge Runtime consumer: a Workers-style `{ fetch }` module importing every
// web Entry Point of the packed tarball. `verify-package.mjs` bundles it with
// esbuild `platform: "neutral"` and runs it in a Web-globals-only vm context.
import * as root from "@pelen/kit";
import * as ai from "@pelen/kit/ai";
import * as themes from "@pelen/kit/themes";
import * as chat from "@pelen/kit/chat";
import * as chatServer from "@pelen/kit/chat/server";
import * as system from "@pelen/kit/system";
import * as systemServer from "@pelen/kit/system/server";
import * as evalClient from "@pelen/kit/eval";
import * as evalServer from "@pelen/kit/eval/server";
import * as media from "@pelen/kit/media";
import * as server from "@pelen/kit/server";
import * as rpc from "@pelen/kit/rpc";
import * as rpcServer from "@pelen/kit/rpc/server";
import * as skills from "@pelen/kit/skills";
import * as testing from "@pelen/kit/testing";
import { createSmokeChatHandler, runRuntimeSmoke } from "./runtime-smoke.mjs";

const MODULES = [root, ai, themes, chat, chatServer, system, systemServer, evalClient, evalServer, media, server, rpc, rpcServer, skills, testing];

export default {
  async fetch(request, env) {
    const { pathname, searchParams } = new URL(request.url);
    if (pathname === "/smoke") {
      const label = searchParams.get("label");
      if (label === null) return new Response("missing ?label=", { status: 400 });
      const { checks } = await runRuntimeSmoke({ label, env });
      return Response.json({ ok: true, checks, modules: MODULES.filter((mod) => Object.keys(mod).length > 0).length });
    }
    if (pathname === "/api/chat") return createSmokeChatHandler({ env })(request);
    return new Response("not found", { status: 404 });
  },
};
