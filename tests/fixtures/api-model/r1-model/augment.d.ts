import type { Pair as LocalPair } from "./index.js";

declare module "./index.js" {
    interface Runner {
        /**
         * Runs with a pair.
         * @param pair - A {@link LocalPair}.
         * @returns The {@link LocalPair}.
         * @see {@link MissingMemberTarget}
         */
        run(pair: LocalPair): LocalPair;
    }
}
