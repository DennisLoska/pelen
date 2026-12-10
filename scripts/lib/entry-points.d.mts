export type EntryPointRuntime = "web" | "host";
export type HostCapability = "fs" | "os" | "child_process";
export interface EntryPointSpec {
  readonly specifier: string;
  readonly srcDir: string;
  readonly runtime: EntryPointRuntime;
  readonly capabilities?: readonly HostCapability[];
}
export declare const ENTRY_POINTS: readonly EntryPointSpec[];
export declare function publicSpecifier(entry: EntryPointSpec): string;
export declare function entryPointForSourcePath(relPath: string): EntryPointSpec | undefined;
export declare function distEntryFile(entry: EntryPointSpec, kind?: "js" | "dts"): string;
