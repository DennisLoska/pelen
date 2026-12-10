// Section: Test Clock, Script Outcomes, Scripted Providers, errors
export { TEST_EPOCH_MS, testClock } from "./clock.js";
export type { TestClock, TestClockOptions } from "./clock.js";
export { PelenAssertionError, PelenScriptError } from "./errors.js";
export type { PelenAssertionErrorOptions, PelenScriptErrorOptions } from "./errors.js";
export { fail, reply } from "./outcomes.js";
export type {
  FailBuilders,
  FailStatusOptions,
  RateLimitedOptions,
  ReplyBuilders,
  ReplyOptions,
  ScriptOutcome,
  ScriptOutcomeKind,
  ScriptedToolCall,
  StreamChunk,
  StreamCutOptions,
  TextReplyOptions,
  ToolCallsReplyOptions,
} from "./outcomes.js";
export { scriptedModel, scriptedProvider } from "./provider.js";
export type {
  Script,
  ScriptedCall,
  ScriptedCallInfo,
  ScriptedModel,
  ScriptedProvider,
  ScriptedProviderOptions,
} from "./provider.js";

// Section: Attempt Trace and assertions (Task 3)

// Section: Seam fakes (Task 4)

// Section: Test Router and chat (Task 5)
