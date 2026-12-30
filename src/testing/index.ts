/**
 * Framework-free Testing Kit with Scripted Providers, a Test Clock, Route assertions, fakes for chat, evals and telemetry, and Select Control Helpers.
 *
 * @packageDocumentation
 */

// Section: Test Clock, Script Outcomes, Scripted Providers, errors
export { TEST_EPOCH_MS, testClock } from "./clock.js";
export type { TestClock, TestClockOptions } from "./clock.js";
export { PelenAssertionError, PelenScriptError } from "./errors.js";
export type { PelenAssertionErrorOptions, PelenScriptErrorOptions } from "./errors.js";
export { fail, reply } from "./outcomes.js";
export type {
  EmbeddingReplyOptions,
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
  TranscriptReplyOptions,
} from "./outcomes.js";
export { scriptedModel, scriptedProvider } from "./provider.js";
export type {
  Script,
  ScriptedCall,
  ScriptedCallInfo,
  ScriptedEmbeddingSnapshot,
  ScriptedModel,
  ScriptedProvider,
  ScriptedProviderOptions,
  ScriptedTranscriptionSnapshot,
} from "./provider.js";

// Section: Attempt Trace and assertions (Task 3)
export { attemptRecorder, collectStream, traceRouter } from "./trace.js";
export type {
  AttemptRecord,
  AttemptRecorder,
  AttemptRecorderOptions,
  CallTrace,
  CollectedStream,
  SkipReason,
  TracedMethod,
} from "./trace.js";
export { expectRoutes, formatTrace } from "./assert.js";
export type { CooldownExpectation, NegatedRouteAssertions, RouteAssertions, RouteMatcher, TraceSource } from "./assert.js";

// Section: Seam fakes (Task 4)
export {
  inspectableCooldownStore,
  recordingEvalStore,
  recordingUsageLedger,
  sequentialIds,
  testSessionStore,
} from "./stores.js";
export type {
  CooldownStoreOperation,
  EvalStoreCall,
  InspectableCooldownStore,
  InspectableCooldownStoreOptions,
  RecordingEvalStore,
  RecordingUsageLedger,
  RecordingUsageLedgerOptions,
  TestSessionStoreOptions,
} from "./stores.js";
export { scriptedSystemProbe, systemSnapshot } from "./system.js";
export type { ScriptedSystemProbe, ScriptedSystemProbeOptions, SystemProbeCall, SystemProbeScript, SystemSnapshotOverrides } from "./system.js";
export { scriptedJudge, scriptedScorer } from "./eval.js";
export type {
  JudgeCall,
  JudgeScript,
  ScorerScript,
  ScorerScriptEntry,
  ScriptedEvalOptions,
  ScriptedJudge,
  ScriptedJudgeOptions,
  ScriptedScorer,
} from "./eval.js";

// Section: Test Router and chat (Task 5)
export { createTestRouter } from "./rig.js";
export type { TestRouter, TestRouterOptions } from "./rig.js";
export { readChatEvents, runChatTurn } from "./chat.js";
export type { ChatTurnInit, ChatTurnResult } from "./chat.js";

// Section: UI controls
export {
  chooseOption,
  chooseSelectValue,
  expectSelected,
  isSelectDisabled,
  listOptions,
  selectOptions,
  selectTrigger,
  selectedValue,
} from "./ui-controls.js";
export type {
  DomDocumentLike,
  DomElementLike,
  DomWindowLike,
  OptionChoice,
  PlaywrightLocatorLike,
  PlaywrightPageLike,
  SelectOptionEntry,
  SelectOptionNodeLike,
  SelectWaitOptions,
} from "./ui-controls.js";
