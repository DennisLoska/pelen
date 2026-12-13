/** Overloads that return a value on one signature. */
export interface MixedRunner {
    /**
     * Runs.
     *
     * @returns The doubled value when given one.
     */
    run(): void;
    run(a: number): number;
}
/** Overloads that all return void. */
export interface VoidRunner {
    /**
     * Stops.
     *
     * @returns Nothing useful.
     */
    stop(): void;
    stop(a: number): Promise<void>;
}
