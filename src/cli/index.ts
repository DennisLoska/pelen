#!/usr/bin/env node
// The `pelen` bin (Scaffold CLI). Runs under Node (`npx`), Bun (`bunx`) and Deno (`deno run npm:@pelen/kit`).
import process from "node:process";
import { defaultSpawn, readOwnVersion, runCli } from "./main.js";

process.exitCode = await runCli(process.argv.slice(2), {
  cwd: process.cwd(),
  env: process.env,
  version: await readOwnVersion(),
  platform: process.platform,
  io: { stdout: (line) => console.log(line), stderr: (line) => console.error(line) },
  spawn: defaultSpawn(process.platform),
});
