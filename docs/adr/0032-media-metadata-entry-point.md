# ADR-0032: Media Metadata Entry Point on Zod

`@pelen/kit/media` is a Web Entry Point with one versioned Zod v4 schema for the metadata of media assets. The guard that confined `zod` to `dist/rpc` now also allows it in `dist/media`.

**Status:** accepted

**Considered Options:**
- **A validator without dependencies:** Keeps `zod` in one place, but it is a second validator to write and test, without error paths or JSON Schema export.
- **The schema in `@pelen/kit/rpc`:** Needs no new guard, but ties a file format to tRPC, which applications that only read sidecars do not use.
- **A package of its own:** Versions would drift apart, which ADR-0005 rejects.
- **A Web Entry Point with `zod` as its only peer (chosen):** `zod` already is an Optional Peer, and nobody who leaves `./media` alone installs it.

**Consequences:**
- `src/media` imports `zod` and its own modules, and no other area imports `src/media`. `tests/boundaries.test.ts` and `npm run verify:package` enforce the first rule on source and `dist/`. `@trpc/*` stays confined to `dist/rpc`.
- Public types are interfaces written by hand, so that declarations and the API Reference keep their documentation. Tests hold schema and types together.
- Reading keeps unknown keys, `extensions` holds application data, and `importLegacyMetadata` moves everything a converter did not take into a namespace. No reader drops data silently.
- A new required field or a new value of a closed list needs a new schema version and an upgrade step. A newer version than the reader knows is an error, never a guess.
- Reading and writing files stays with the application, so the Entry Point runs on every Runtime.
- The reasons for the single fields are in the [design spec](../specs/2027-01-01-media-metadata-design.md).
