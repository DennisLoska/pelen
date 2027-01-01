import type { JSX } from "solid-js";
import type { AiCapability, AiLadderCapability } from "../../chat/index.js";
import type { ThemePreference } from "../../themes/index.js";

/** Built-in locale identifiers with bundled `@pelen/kit/ui` dictionaries. */
export type PelenUiBuiltInLocale = "en" | "de";

/** Locale identifier accepted by {@link PelenUiProvider}, supporting built-in locales or any BCP-47 tag. */
export type PelenUiLocale = PelenUiBuiltInLocale | (string & {});

/** Localized copy for UI Primitives (`Spinner`, `Select`, `Combobox`, `Dialog`, `Sheet`, `Toaster`, `LanguagePicker`, `FileInput`, `ProgressBar`, `DropdownMenu`). */
export interface PelenUiPrimitivesMessages {
  /** Default screen-reader label for {@link Spinner}. */
  readonly loading: string;
  /** Default accessible label for close buttons in dialogs, sheets, and toasts. */
  readonly close: string;
  /** Default accessible label for dropdown menu regions. */
  readonly menu: string;
  /** Default accessible label for single-value progress bars without a visible label. */
  readonly progress: string;
  /** Default accessible label for segmented progress bars without a visible label. */
  readonly progressBreakdown: string;
  /** Fallback accessible label for {@link Select} popup regions without a field label. */
  readonly selectOptions: string;
  /** Formats the accessible label for a labelled {@link Select} or {@link Combobox} popup region. */
  readonly selectOptionsFor: (label: string) => string;
  /** Formats a selected {@link Select} value that is missing from `options`. */
  readonly selectUnavailableValue: (value: string) => string;
  /** Default empty-state text shown inside {@link Combobox} when filtering matches zero options. */
  readonly comboboxEmpty: string;
  /** Fallback accessible label for the {@link Combobox} toggle button without a field label. */
  readonly comboboxToggleOptions: string;
  /** Formats the accessible label for a labelled {@link Combobox} toggle button. */
  readonly comboboxShowOptionsFor: (label: string) => string;
  /** Fallback accessible label for {@link Combobox} popup regions without a field label. */
  readonly comboboxOptions: string;
  /** Default mobile sheet title for {@link LanguagePicker}. */
  readonly languageTitle: string;
  /** Default accessible label for {@link LanguagePicker} triggers and listbox. */
  readonly languageAriaLabel: string;
  /** Default placeholder when no language matches in {@link LanguagePicker}. */
  readonly languagePlaceholder: string;
  /** Default search input placeholder and accessible label in {@link LanguagePicker}. */
  readonly languageSearchPlaceholder: string;
  /** Default empty message when no languages match in {@link LanguagePicker}. */
  readonly languageEmpty: string;
  /** Accessible label for the clear-search button in {@link LanguagePicker}. */
  readonly languageClearSearch: string;
  /** Formats the polite live count of matching languages in {@link LanguagePicker}. */
  readonly languageAvailableCount: (count: number) => string;
  /** Default button label for single-file {@link FileInput}. */
  readonly fileChooseSingle: string;
  /** Default button label for multi-file {@link FileInput}. */
  readonly fileChooseMultiple: string;
  /** Default title for single-file {@link FileDropzone}. */
  readonly fileDropSingle: string;
  /** Default title for multi-file {@link FileDropzone}. */
  readonly fileDropMultiple: string;
  /** Formats the accepted file types helper line in {@link FileDropzone}. */
  readonly fileAccepted: (accept: string) => string;
}

/** Localized copy for {@link ThemeSwitcher}. */
export interface PelenUiThemeMessages {
  /** Accessible label for the desktop popover trigger in {@link ThemeSwitcher}. */
  readonly changeTheme: string;
  /** Accessible label for the mobile sheet trigger in {@link ThemeSwitcher}. */
  readonly selectTheme: string;
  /** Heading and radiogroup label for {@link ThemeSwitcher}. */
  readonly theme: string;
  /** Display label for the `"system"` theme preference. */
  readonly system: string;
  /** Display label for the `"light"` theme palette. */
  readonly light: string;
  /** Display label for dark color scheme terminology. */
  readonly dark: string;
  /** Resolves a display label for any theme preference, receiving its id and built-in default label. */
  readonly themeLabel?: (id: ThemePreference, defaultLabel: string) => string;
}

/** Localized copy for {@link AppShell}, {@link MobileTopbar}, {@link Sidebar}, and {@link SidebarNav}. */
export interface PelenUiShellMessages {
  /** Default accessible label for the primary desktop navigation landmark. */
  readonly mainNav: string;
  /** Accessible label for the mobile drawer navigation landmark. */
  readonly mobileNav: string;
  /** Screen-reader heading for the mobile navigation sheet. */
  readonly navigation: string;
  /** Accessible label for the mobile navigation drawer trigger button. */
  readonly openNavigation: string;
  /** Accessible label for the optional header status strip region. */
  readonly headerStatus: string;
  /** Default accessible label for {@link Sidebar} landmarks when no label is supplied. */
  readonly sidebar: string;
  /** Default accessible label for the resize separator in {@link Sidebar}. */
  readonly resizeSidebar: string;
  /** Accessible label for popping out a {@link Sidebar} into a floating window. */
  readonly popOutSidebar: string;
  /** Accessible label for docking a popped-out {@link Sidebar} back into place. */
  readonly dockSidebar: string;
  /** Accessible label for collapsing the desktop sidebar in {@link AppShell} and {@link Sidebar}. */
  readonly collapseSidebar: string;
  /** Accessible label for expanding a collapsed desktop sidebar in {@link AppShell} and {@link Sidebar}. */
  readonly expandSidebar: string;
  /** Formats the accessible label for submenu expand/collapse triggers in {@link SidebarNav}. */
  readonly toggleSection: (label: string) => string;
}

/** Localized copy for chat surfaces, composer, thread, messages, attachments, and session list. */
export interface PelenUiChatMessages {
  /** Default title and landmark name for {@link ChatSidebar}. */
  readonly assistantTitle: string;
  /** Default accessible label for {@link ChatLauncher}. */
  readonly openAssistant: string;
  /** Accessible label for the close button in {@link ChatSidebar}. */
  readonly closeAssistant: string;
  /** Accessible label for the resize separator in {@link ChatSidebar}. */
  readonly resizeAssistant: string;
  /** Screen-reader label for the full-page expand link in {@link ChatSidebar}. */
  readonly openFullPage: string;
  /** Accessible label for "New chat" buttons in {@link ChatSidebar} and {@link ChatSessionList}. */
  readonly newChat: string;
  /** Accessible label for the suggestion chips list in {@link ChatPanel}. */
  readonly suggestions: string;
  /** Label for the compact session usage summary bar in {@link ChatPanel}. */
  readonly session: string;
  /** Default placeholder for {@link ChatComposer}. */
  readonly messagePlaceholder: string;
  /** Accessible label for the {@link ChatComposer} textarea. */
  readonly messageLabel: string;
  /** Accessible label for the file attachment trigger in {@link ChatComposer}. */
  readonly attachFiles: string;
  /** Accessible label for starting voice recording in {@link ChatComposer}. */
  readonly startVoiceInput: string;
  /** Accessible label for starting Voice Activity Detection (VAD). */
  readonly startVad: string;
  /** Accessible label for stopping Voice Activity Detection (VAD). */
  readonly stopVad: string;
  /** Accessible label while Voice Activity Detection (VAD) detects active speech. */
  readonly vadListeningSpeech: string;
  /** Accessible label while voice audio is transcribing in {@link ChatComposer}. */
  readonly transcribing: string;
  /** Accessible label for the send button in {@link ChatComposer}. */
  readonly sendMessage: string;
  /** Accessible label for the stop-streaming button in {@link ChatComposer}. */
  readonly stopGenerating: string;
  /** Accessible label for the active voice recording group in {@link ChatComposer}. */
  readonly voiceRecording: string;
  /** Accessible label for canceling an active recording in {@link ChatComposer}. */
  readonly cancelRecording: string;
  /** Accessible label for stopping and submitting an active recording in {@link ChatComposer}. */
  readonly stopRecording: string;
  /** Accessible label for canceling an in-flight voice transcription in {@link ChatComposer}. */
  readonly cancelTranscription: string;
  /** Screen-reader text shown while waiting for the first streamed assistant part. */
  readonly assistantThinking: string;
  /** Default live label in {@link ChatActivityIndicator} while streaming. */
  readonly thinking: string;
  /** Fallback live label in {@link ChatActivityIndicator} when a tool has an empty name. */
  readonly working: string;
  /** Formats the completed tool-step disclosure count in {@link ChatActivityIndicator}. */
  readonly stepCount: (count: number) => string;
  /** Disclosure summary label for reasoning blocks in {@link ChatMessage}. */
  readonly reasoning: string;
  /** Fallback accessible label for embedded assistant videos in {@link ChatMessage}. */
  readonly video: string;
  /** Status label rendered beneath an aborted assistant message. */
  readonly stopped: string;
  /** Button label for retrying a failed assistant message. */
  readonly retry: string;
  /** Accessible label for the copy-message button in {@link ChatMessage}. */
  readonly copyMessage: string;
  /** Polite screen-reader confirmation after copying a message. */
  readonly copied: string;
  /** Accessible label for the regenerate button in {@link ChatMessage}. */
  readonly regenerateResponse: string;
  /** Fallback label for unregistered or throwing custom chat cards. */
  readonly unsupportedCard: string;
  /** Button label for scrolling back to the bottom of {@link ChatThread}. */
  readonly jumpToLatest: string;
  /** Button label for scrolling to the start of a newly completed answer in {@link ChatThread}. */
  readonly jumpToAnswer: string;
  /** Accessible label for attachment lists in {@link AttachmentStrip} and user messages. */
  readonly attachments: string;
  /** Status text for queued attachments. */
  readonly attachmentQueued: string;
  /** Status text for uploading attachments. */
  readonly attachmentUploading: string;
  /** Status text for ready attachments. */
  readonly attachmentReady: string;
  /** Status text for failed attachments. */
  readonly attachmentError: string;
  /** Formats the progress bar accessible label for an uploading attachment. */
  readonly uploadingAttachment: (name: string) => string;
  /** Formats the retry button accessible label for a failed attachment. */
  readonly retryAttachment: (name: string) => string;
  /** Formats the remove button accessible label for an attachment. */
  readonly removeAttachment: (name: string) => string;
  /** Fallback text when a user media attachment fails to load. */
  readonly attachmentUnavailable: string;
  /** Fallback accessible label for opening an assistant image without alt or title text. */
  readonly viewImage: string;
  /** Formats the accessible label for opening a named image attachment. */
  readonly viewAttachment: (name: string) => string;
  /** Status label for a running tool call in {@link ToolCallPill}. */
  readonly toolRunning: string;
  /** Status label for a completed tool call in {@link ToolCallPill}. */
  readonly toolDone: string;
  /** Status label for a failed tool call in {@link ToolCallPill}. */
  readonly toolFailed: string;
  /** Header title in {@link ChatSessionList}. */
  readonly chats: string;
  /** Accessible navigation landmark label in {@link ChatSessionList}. */
  readonly conversations: string;
  /** Accessible label for expanding a collapsed {@link ChatSessionList}. */
  readonly expandSessions: string;
  /** Accessible label for collapsing {@link ChatSessionList}. */
  readonly collapseSessions: string;
  /** Button label to enter multi-select mode in {@link ChatSessionList}. */
  readonly select: string;
  /** Checkbox label to select all sessions in {@link ChatSessionList}. */
  readonly selectAll: string;
  /** Formats the selected session count in {@link ChatSessionList}. */
  readonly selectedCount: (count: number) => string;
  /** Accessible label for exiting multi-select mode in {@link ChatSessionList}. */
  readonly cancelSelection: string;
  /** Visible button label for exiting multi-select mode in {@link ChatSessionList}. */
  readonly done: string;
  /** Empty-state heading in {@link ChatSessionList}. */
  readonly noConversationsTitle: string;
  /** Empty-state description in {@link ChatSessionList}. */
  readonly noConversationsDescription: string;
  /** Formats the per-session message count in {@link ChatSessionList}. */
  readonly messageCount: (count: number) => string;
  /** Menu item label for renaming a session. */
  readonly rename: string;
  /** Formats the accessible label for the inline rename input of a session. */
  readonly renameSession: (title: string) => string;
  /** Accessible label for saving an inline session rename. */
  readonly saveTitle: string;
  /** Accessible label for canceling an inline session rename. */
  readonly cancelRename: string;
  /** Error text shown when renaming a session fails. */
  readonly renameFailed: string;
  /** Formats the accessible label for selecting a session checkbox. */
  readonly selectSession: (title: string) => string;
  /** Formats the accessible label for a session's actions menu button. */
  readonly sessionActions: (title: string) => string;
  /** Action label for deleting a session. */
  readonly delete: string;
  /** Inline confirmation prompt when deleting a single session. */
  readonly deleteChatConfirm: string;
  /** Formats the accessible label for confirming deletion of a named session. */
  readonly confirmDeleteSession: (title: string) => string;
  /** Formats the accessible label for canceling deletion of a named session. */
  readonly cancelDeleteSession: (title: string) => string;
  /** Formats the bulk-delete button label when one or more sessions are selected. */
  readonly deleteSelected: (count: number) => string;
  /** Bulk-delete button label when zero sessions are selected. */
  readonly selectChatsToDelete: string;
  /** Formats the bulk-delete inline confirmation prompt. */
  readonly deleteChatsConfirm: (count: number) => string;
  /** Formats the accessible label for confirming bulk deletion. */
  readonly confirmBulkDelete: (count: number) => string;
  /** Accessible label for canceling bulk deletion. */
  readonly cancelBulkDelete: string;
  /** Generic cancel button label in chat confirmation bars. */
  readonly cancel: string;
}

/** Localized copy for AI Settings panels, fallback ladder editor, model picker/manager, and provider status list. */
export interface PelenUiAiSettingsMessages {
  /** Alert title when saving or resetting AI settings fails. */
  readonly updateErrorTitle: string;
  /** Alert description when saving or resetting AI settings fails. */
  readonly updateErrorDescription: string;
  /** Alert title when loading AI settings fails. */
  readonly loadErrorTitle: string;
  /** Alert description when loading AI settings fails. */
  readonly loadErrorDescription: string;
  /** Retry button label in AI settings error alerts. */
  readonly tryAgain: string;
  /** Card title for the active model summary in {@link AiSettingsPanel}. */
  readonly activeModelTitle: string;
  /** Card description for the active model summary in {@link AiSettingsPanel}. */
  readonly activeModelDescription: string;
  /** Badge label when an explicit Model Override is active. */
  readonly sourceOverride: string;
  /** Badge label when Deployment Defaults are active. */
  readonly sourceDefaults: string;
  /** Placeholder text when no active model is configured. */
  readonly noActiveModel: string;
  /** Prefix label shown before the fallback ladder summary in {@link AiSettingsPanel}. */
  readonly fallbackLadderPrefix: string;
  /** Alert title when the active model is unavailable. */
  readonly activeModelUnavailableTitle: string;
  /** Alert description when no active model is configured and the route is unavailable. */
  readonly activeModelUnconfigured: string;
  /** Alert description when the active model is unavailable without a known cooldown timestamp. */
  readonly activeModelUnavailable: string;
  /** Prefix placed before the `<time>` cooldown element in the unavailable active-model alert. */
  readonly activeModelUnavailableUntilPrefix: string;
  /** Suffix placed after the `<time>` cooldown element in the unavailable active-model alert. */
  readonly activeModelUnavailableUntilSuffix: string;
  /** Card title for the model selector when ladder editing is not enabled. */
  readonly chooseModelTitle: string;
  /** Card title for the model override selector when ladder editing is enabled. */
  readonly modelOverrideTitle: string;
  /** Card description for the model override selector. */
  readonly modelOverrideDescription: string;
  /** Card title for the provider status section in {@link AiSettingsPanel}. */
  readonly providersTitle: string;
  /** Card description for the provider status section in {@link AiSettingsPanel}. */
  readonly providersDescription: string;
  /** Heading and radiogroup label for Quick Picks in {@link ModelPicker}. */
  readonly quickPicks: string;
  /** Search field label in {@link ModelPicker} and {@link ModelManager}. */
  readonly searchModels: string;
  /** Search placeholder in {@link ModelPicker}. */
  readonly searchModelsPlaceholder: string;
  /** Empty-state text when no models match the filter. */
  readonly noModelsMatch: string;
  /** Progress text shown while discovering new models in {@link ModelPicker}. */
  readonly checkingNewModels: string;
  /** Save button label in {@link ModelPicker}. */
  readonly saveOverride: string;
  /** Reset button label in {@link ModelPicker}. */
  readonly resetToDefaults: string;
  /** Capability badge label for `"vision"`. */
  readonly capabilityVision: string;
  /** Capability badge label for `"tools"`. */
  readonly capabilityTools: string;
  /** Capability badge label for `"json"`. */
  readonly capabilityJson: string;
  /** Discovery source badge for `"live"`. */
  readonly sourceLive: string;
  /** Discovery source badge for `"stale"` (cached). */
  readonly sourceStale: string;
  /** Discovery source badge for `"catalog"`. */
  readonly sourceCatalog: string;
  /** Discovery source badge for `"saved"`. */
  readonly sourceSaved: string;
  /** Discovery issue message for `"unconfigured"`. */
  readonly issueUnconfigured: string;
  /** Discovery issue message for `"unsupported"`. */
  readonly issueUnsupported: string;
  /** Discovery issue message for `"unauthorized"`. */
  readonly issueUnauthorized: string;
  /** Discovery issue message for `"rate_limited"`. */
  readonly issueRateLimited: string;
  /** Discovery issue message for `"timeout"`. */
  readonly issueTimeout: string;
  /** Discovery issue message for `"unavailable"`. */
  readonly issueUnavailable: string;
  /** Card title in {@link ModelManager}. */
  readonly modelsTitle: string;
  /** Card description in {@link ModelManager}. */
  readonly modelsDescription: string;
  /** Refresh button label in {@link ModelManager} and ladder controls. */
  readonly refreshModels: string;
  /** Search input placeholder in {@link ModelManager}. */
  readonly filterModelsPlaceholder: string;
  /** Provider select label in {@link ModelManager} and {@link FallbackLadderEditor}. */
  readonly providerLabel: string;
  /** Filter option label for showing all providers in {@link ModelManager}. */
  readonly allProviders: string;
  /** Formats the section `aria-label` for a provider inside {@link ModelManager}. */
  readonly providerModelsSection: (provider: string) => string;
  /** Formats the list `aria-label` for a provider's models inside {@link ModelManager}. */
  readonly providerModelsList: (provider: string) => string;
  /** Formats the enabled/total model summary for a provider in {@link ModelManager}. */
  readonly enabledCount: (enabled: number, total: number) => string;
  /** Prefix shown before the last-checked timestamp in {@link ModelManager}. */
  readonly lastChecked: string;
  /** Status text shown while loading a provider's models. */
  readonly loadingModels: string;
  /** Badge shown on models currently referenced by the override or ladder. */
  readonly inUseBadge: string;
  /** Badge shown on disabled models in {@link ModelManager}. */
  readonly disabledBadge: string;
  /** Reason shown when a model cannot be disabled because of the active Model Override. */
  readonly usedByOverride: string;
  /** Reason shown when a model cannot be disabled because of the fallback ladder. */
  readonly usedByLadder: string;
  /** Formats the switch `aria-label` for enabling or disabling a model. */
  readonly enableModelAria: (model: string, provider: string) => string;
  /** Formats the polite live announcement after toggling a model. */
  readonly modelEnabledAnnouncement: (model: string, enabled: boolean) => string;
  /** Polite live announcement after refreshing all shown providers. */
  readonly modelsRefreshedAnnouncement: string;
  /** Polite live announcement when one or more providers failed to refresh. */
  readonly modelsRefreshPartialFailureAnnouncement: string;
  /** Error message when attempting to disable an in-use model fails with conflict. */
  readonly modelInUseError: string;
  /** Generic error message when toggling a model fails. */
  readonly modelUpdateError: string;
  /** Card title in {@link FallbackLadderEditor}. */
  readonly fallbackLadderTitle: string;
  /** Accessible label for the ordered route list in {@link FallbackLadderEditor}. */
  readonly fallbackRoutesList: string;
  /** Formats the notice shown when a Model Override supersedes the fallback ladder. */
  readonly pinnedNotice: (model: string) => string;
  /** Base notice shown when the saved ladder is no longer valid under policy. */
  readonly invalidLadderBase: string;
  /** Action suffix for the invalid-ladder notice in editable mode. */
  readonly invalidLadderEditable: string;
  /** Action suffix for the invalid-ladder notice in read-only mode. */
  readonly invalidLadderReadOnly: string;
  /** Badge label on the first step of the fallback ladder. */
  readonly defaultStepBadge: string;
  /** Fallback badge when a provider's readiness status is missing. */
  readonly statusUnavailable: string;
  /** Tooltip explaining advisory status on an unsaved ladder step. */
  readonly statusAdvisoryUnsaved: string;
  /** Tooltip explaining advisory status on an invalid saved ladder step. */
  readonly statusReflectsDeployment: string;
  /** Tooltip on the drag handle in {@link FallbackLadderEditor}. */
  readonly dragToReorder: string;
  /** Formats the model select `aria-label` for a ladder step. */
  readonly modelForStep: (step: string) => string;
  /** Formats the refresh button `aria-label` for a ladder step. */
  readonly refreshModelsForStep: (step: string) => string;
  /** Formats the move-up button `aria-label` for a ladder step. */
  readonly moveStepUp: (step: string) => string;
  /** Formats the move-down button `aria-label` for a ladder step. */
  readonly moveStepDown: (step: string) => string;
  /** Tooltip for the move-up button in {@link FallbackLadderEditor}. */
  readonly moveUp: string;
  /** Tooltip for the move-down button in {@link FallbackLadderEditor}. */
  readonly moveDown: string;
  /** Formats the remove button `aria-label` for a ladder step. */
  readonly removeStep: (step: string) => string;
  /** Tooltip for the remove button in {@link FallbackLadderEditor}. */
  readonly remove: string;
  /** Formats the polite live announcement after reordering a step. */
  readonly movedStepAnnouncement: (step: string, position: number, total: number) => string;
  /** Formats the polite live announcement after removing a step. */
  readonly removedStepAnnouncement: (step: string) => string;
  /** Formats the polite live announcement after adding a step. */
  readonly addedStepAnnouncement: (
    provider: string,
    model: string,
    position: number,
    total: number,
  ) => string;
  /** Footnote shown when the same provider appears multiple times in the ladder. */
  readonly sharedCooldownNote: string;
  /** Button label and group `aria-label` for adding a fallback step. */
  readonly addFallbackStep: string;
  /** Submit button label inside the inline add-step form. */
  readonly addStep: string;
  /** Cancel button label inside the inline add-step form. */
  readonly cancel: string;
  /** Model select label inside the inline add-step form. */
  readonly modelLabel: string;
  /** Placeholder when no models are available to add for the chosen provider. */
  readonly noAvailableModels: string;
  /** Formats the note when every enabled model of a provider is already on the ladder. */
  readonly allProviderModelsOnLadder: (provider: string) => string;
  /** Formats the note when the ladder reaches its maximum step count. */
  readonly ladderAtLimit: (limit: number) => string;
  /** Label preceding quick re-add buttons for removed deployment providers. */
  readonly addBackToLadder: string;
  /** Formats the button label for re-adding a removed provider. */
  readonly addProvider: (provider: string) => string;
  /** Formats the note when a removed provider has zero enabled models. */
  readonly noEnabledModelsForProvider: (provider: string) => string;
  /** Conflict error message when saving the fallback ladder. */
  readonly ladderWriteConflict: string;
  /** Validation error message when saving the fallback ladder. */
  readonly ladderWriteInvalid: string;
  /** Unavailable error message when saving the fallback ladder. */
  readonly ladderWriteUnavailable: string;
  /** Button label to rebase onto a newer revision already loaded. */
  readonly useLatestRevision: string;
  /** Button label to reload the latest revision after a conflict. */
  readonly reloadAndReview: string;
  /** Primary save button label in {@link FallbackLadderEditor}. */
  readonly saveLadder: string;
  /** Discard button label in {@link FallbackLadderEditor}. */
  readonly discardChanges: string;
  /** Reset button label in {@link FallbackLadderEditor}. */
  readonly resetLadderToDefaults: string;
  /** Refresh button label in {@link ProviderStatusList}. */
  readonly refresh: string;
  /** Screen-reader spinner label while refreshing providers. */
  readonly refreshing: string;
  /** Provider readiness badge text for `"ready"`. */
  readonly providerStateReady: string;
  /** Provider readiness badge text for `"cooldown"`. */
  readonly providerStateCooldown: string;
  /** Provider readiness badge text for `"unconfigured"`. */
  readonly providerStateUnconfigured: string;
  /** Prefix before the cooldown expiry time in {@link ProviderStatusList}. */
  readonly cooldownUntil: string;
  /** Badge shown when a provider's spending cap is exceeded. */
  readonly capExceeded: string;
  /** Formats the budget progressbar `aria-label` for a provider. */
  readonly budgetUsageAria: (provider: string) => string;
  /** Formats the request rate-limit chip in {@link ProviderStatusList}. */
  readonly rateLimitRequests: (remaining: number, limit?: number) => string;
  /** Formats the token rate-limit chip in {@link ProviderStatusList}. */
  readonly rateLimitTokens: (remaining: string, limit?: string) => string;
  /** Formats the remaining credits chip in {@link ProviderStatusList}. */
  readonly credits: (formatted: string, count: number) => string;
  /** Formats the provider balance chip in {@link ProviderStatusList}. */
  readonly balance: (amount: string) => string;
}

/** Localized copy for {@link UsageCostPanel} and {@link CostBadge}. */
export interface PelenUiUsageMessages {
  /** Heading of {@link UsageCostPanel}. */
  readonly title: string;
  /** Subtitle of {@link UsageCostPanel}. */
  readonly description: string;
  /** Accessible label for the time-range select in {@link UsageCostPanel}. */
  readonly timeRangeLabel: string;
  /** Time-range option label for `"24h"`. */
  readonly range24h: string;
  /** Time-range option label for `"7d"`. */
  readonly range7d: string;
  /** Time-range option label for `"30d"`. */
  readonly range30d: string;
  /** Time-range option label for `"all"`. */
  readonly rangeAll: string;
  /** Refresh button label in {@link UsageCostPanel}. */
  readonly refresh: string;
  /** Spinner label while refreshing usage data. */
  readonly refreshing: string;
  /** Alert title when loading usage fails. */
  readonly loadErrorTitle: string;
  /** Retry button label in usage error alerts. */
  readonly retry: string;
  /** Empty-state title when zero requests were recorded in the selected range. */
  readonly emptyTitle: string;
  /** Empty-state description when zero requests were recorded in the selected range. */
  readonly emptyDescription: string;
  /** KPI card label for estimated spend. */
  readonly estimatedSpend: string;
  /** KPI subtitle when some requests lack pricing data. */
  readonly partialEstimateSubtitle: string;
  /** KPI subtitle when all requests were priced with configured rates. */
  readonly configuredRatesSubtitle: string;
  /** KPI card label for request count. */
  readonly requests: string;
  /** KPI card label for total tokens. */
  readonly totalTokens: string;
  /** Formats the input/output token breakdown subtitle on the total-tokens KPI card. */
  readonly tokensInOut: (input: string, output: string) => string;
  /** Formats the tooltip title on the total-tokens KPI card. */
  readonly totalTokensTitle: (total: string) => string;
  /** KPI card label for cached input tokens. */
  readonly cachedInput: string;
  /** Subtitle when cached input token accounting is unavailable. */
  readonly unavailable: string;
  /** Subtitle when cached input token accounting is present. */
  readonly promptCacheHits: string;
  /** Card title for the budget section. */
  readonly budgetTitle: string;
  /** Card description for the budget section. */
  readonly budgetDescription: string;
  /** Badge label when budget mode is `"warn"`. */
  readonly budgetWarnOnly: string;
  /** Badge label when budget mode is `"enforce"`. */
  readonly budgetEnforcing: string;
  /** Row label for the aggregate total-spend budget cap. */
  readonly budgetTotalSpend: string;
  /** Badge label when a budget cap is actively blocking requests. */
  readonly budgetBlocked: string;
  /** Badge label when a budget cap is exceeded without blocking. */
  readonly budgetExceeded: string;
  /** Formats the budget utilization progressbar `aria-label`. */
  readonly budgetUtilizationAria: (label: string) => string;
  /** Card title for the breakdown tables section. */
  readonly breakdownTitle: string;
  /** Card description for the breakdown tables section. */
  readonly breakdownDescription: string;
  /** Fallback text when the ledger only provides aggregate totals. */
  readonly breakdownUnavailable: string;
  /** Fallback text when a breakdown tab has zero rows. */
  readonly breakdownEmpty: string;
  /** Breakdown tab label for providers. */
  readonly tabProviders: string;
  /** Breakdown tab label for models. */
  readonly tabModels: string;
  /** Breakdown tab label for scopes. */
  readonly tabScopes: string;
  /** Table column header for provider rows. */
  readonly colProvider: string;
  /** Table column header for model rows. */
  readonly colModel: string;
  /** Table column header for scope rows. */
  readonly colScope: string;
  /** Table column header for request counts. */
  readonly colRequests: string;
  /** Table column header for token counts. */
  readonly colTokens: string;
  /** Table column header for estimated spend. */
  readonly colEstSpend: string;
  /** Fallback key label for usage rows with a `null` scope. */
  readonly unscoped: string;
  /** Formats the cell tooltip showing exact total, input, and output tokens. */
  readonly rowTokensTitle: (total: string, input: string, output: string) => string;
  /** Footer note explaining that costs are estimated using configured rates. */
  readonly footerConfiguredRates: string;
  /** Prefix before the snapshot update timestamp in the footer. */
  readonly updated: string;
  /** Formats the warning badge for unpriced requests. */
  readonly incompletePricingBadge: (count: string) => string;
  /** Formats the badge for requests with unreported token counts. */
  readonly unreportedTokensBadge: (count: string) => string;
  /** Warning badge when usage history was truncated. */
  readonly historyTruncatedBadge: string;
  /** Formats the polite live announcement while loading usage. */
  readonly statusLoading: (range: string) => string;
  /** Formats the polite live announcement while refreshing usage. */
  readonly statusRefreshing: (range: string) => string;
  /** Formats the polite live announcement when loading usage fails. */
  readonly statusError: (message: string) => string;
  /** Formats the polite live announcement when usage is displayed. */
  readonly statusShowing: (range: string, updated: string) => string;
  /** Formats the polite live announcement when usage is ready without a snapshot. */
  readonly statusReady: (range: string) => string;
  /** Short token unit suffix displayed inside {@link CostBadge}. */
  readonly tokenShortUnit: string;
  /** Formats the accessible label for an exact estimated cost in {@link CostBadge}. */
  readonly estimatedCostAria: (amount: string) => string;
  /** Formats the accessible label for a partial estimated cost in {@link CostBadge}. */
  readonly estimatedCostIncompleteAria: (amount: string) => string;
  /** Accessible label when pricing is incomplete without a cost amount. */
  readonly partialEstimateOnlyAria: string;
  /** Formats the accessible label for exact token counts in {@link CostBadge}. */
  readonly tokensAria: (count: string) => string;
}

/** Localized copy for {@link CodeBlock}. */
export interface PelenUiCodeMessages {
  /** Fallback header label when neither `filename` nor `language` is provided. */
  readonly defaultTitle: string;
  /** Accessible label for the copy-code button before copying. */
  readonly copyCode: string;
  /** Accessible label for the copy-code button after copying. */
  readonly copiedCode: string;
}

/** Localized copy for {@link DataTable}, {@link DiffView}, {@link BarChart}, and {@link SequenceCard}. */
export interface PelenUiDataMessages {
  /** Default placeholder for {@link DataTable} search inputs. */
  readonly searchPlaceholder: string;
  /** Fallback accessible label for {@link DataTable} search inputs. */
  readonly searchTableAria: string;
  /** Density toggle button label in default density mode. */
  readonly density: string;
  /** Density toggle button label in compact density mode. */
  readonly compact: string;
  /** Default empty-state text in {@link DataTable}. */
  readonly noResults: string;
  /** Empty-state text when {@link DiffView} inputs are identical. */
  readonly noDifferences: string;
  /** Screen-reader prefix for added lines in {@link DiffView}. */
  readonly diffAddedSr: string;
  /** Screen-reader prefix for removed lines in {@link DiffView}. */
  readonly diffRemovedSr: string;
  /** Fallback accessible label for {@link BarChart} SVGs without a title or ariaLabel. */
  readonly barChart: string;
  /** Formats the progressbar `aria-label` in {@link SequenceCard}. */
  readonly sequenceProgress: (title: string) => string;
  /** Status badge label for `"pending"` sequence tone. */
  readonly sequencePending: string;
  /** Status badge label for `"running"` sequence tone. */
  readonly sequenceRunning: string;
  /** Status badge label for `"ok"` sequence tone. */
  readonly sequenceOk: string;
  /** Status badge label for `"resumed"` sequence tone. */
  readonly sequenceResumed: string;
  /** Status badge label for `"skipped"` sequence tone. */
  readonly sequenceSkipped: string;
  /** Status badge label for `"warning"` sequence tone. */
  readonly sequenceWarning: string;
  /** Status badge label for `"failed"` sequence tone. */
  readonly sequenceFailed: string;
  /** Status badge label for `"interrupted"` sequence tone. */
  readonly sequenceInterrupted: string;
}

/** Localized copy for {@link AudioPlayer}, {@link VideoPlayer}, {@link ImageViewer}, {@link MediaCard}, and {@link AssetGrid}. */
export interface PelenUiMediaMessages {
  /** Fallback text when {@link AudioPlayer} receives an unsafe or invalid URL. */
  readonly audioUnavailable: string;
  /** Fallback accessible group label for {@link AudioPlayer}. */
  readonly audioPlayer?: string;
  /** Formats the accessible group label for a titled {@link AudioPlayer}. */
  readonly audioPlayerFor?: (title: string) => string;
  /** Fallback accessible label for the {@link AudioPlayer} seek slider. */
  readonly audioTimeline: string;
  /** Formats the seek slider `aria-label` for titled audio or video media. */
  readonly seekMedia: (title: string) => string;
  /** Formats the `aria-valuetext` playback position string. */
  readonly timeOf: (current: string, total: string) => string;
  /** Accessible label for playing audio. */
  readonly playAudio: string;
  /** Accessible label for pausing audio. */
  readonly pauseAudio: string;
  /** Accessible label for muting audio. */
  readonly muteAudio: string;
  /** Accessible label for unmuting audio. */
  readonly unmuteAudio: string;
  /** Formats the playback-rate button `aria-label` in {@link AudioPlayer}. */
  readonly playbackRateAria: (rate: number) => string;
  /** Formats the download link `aria-label` in {@link AudioPlayer} and {@link ImageViewer}. */
  readonly download: (name: string) => string;
  /** Fallback text when {@link VideoPlayer} receives an unsafe or invalid URL. */
  readonly videoUnavailable: string;
  /** Fallback accessible label for {@link VideoPlayer}. */
  readonly videoPlayer: string;
  /** Formats the accessible label for a titled {@link VideoPlayer}. */
  readonly videoPlayerFor: (title: string) => string;
  /** Fallback accessible label for the {@link VideoPlayer} seek slider. */
  readonly videoTimeline: string;
  /** Accessible label for playing video. */
  readonly playVideo: string;
  /** Accessible label for pausing video. */
  readonly pauseVideo: string;
  /** Accessible label for muting video. */
  readonly muteVideo: string;
  /** Accessible label for unmuting video. */
  readonly unmuteVideo: string;
  /** Accessible label for the video volume slider. */
  readonly videoVolume: string;
  /** Accessible label for the video settings button. */
  readonly videoSettings: string;
  /** Accessible label for the video settings popover. */
  readonly videoSettingsMenu: string;
  /** Heading for the playback speed controls in {@link VideoPlayer}. */
  readonly playbackSpeed: string;
  /** Heading for the frame step controls in {@link VideoPlayer}. */
  readonly frameStep: string;
  /** Button label for stepping backward one frame in {@link VideoPlayer}. */
  readonly previousFrameLabel: string;
  /** Button label for stepping forward one frame in {@link VideoPlayer}. */
  readonly nextFrameLabel: string;
  /** Formats the tooltip for stepping backward one frame. */
  readonly previousFrameTitle: (fps: number) => string;
  /** Formats the tooltip for stepping forward one frame. */
  readonly nextFrameTitle: (fps: number) => string;
  /** Toggle label for looping playback in {@link VideoPlayer}. */
  readonly loopVideo: string;
  /** Formats the download clip `aria-label` in {@link VideoPlayer}. */
  readonly downloadClipAria: (name: string) => string;
  /** Visible link label for downloading a video clip in {@link VideoPlayer}. */
  readonly downloadClip: string;
  /** Accessible label for entering fullscreen in {@link VideoPlayer}. */
  readonly fullscreen: string;
  /** Accessible label for exiting fullscreen in {@link VideoPlayer}. */
  readonly exitFullscreen: string;
  /** Fallback dialog title for {@link ImageViewer}. */
  readonly imageViewer: string;
  /** Accessible label for zooming in within {@link ImageViewer}. */
  readonly zoomIn: string;
  /** Accessible label for zooming out within {@link ImageViewer}. */
  readonly zoomOut: string;
  /** Accessible label for closing {@link ImageViewer}. */
  readonly closeImageViewer: string;
  /** Fallback text when {@link ImageViewer} has no safe images to show. */
  readonly noDisplayableImages: string;
  /** Fallback text when an image fails to load inside {@link ImageViewer}. */
  readonly unableToLoadImage: string;
  /** Accessible label for navigating to the previous image in {@link ImageViewer}. */
  readonly previousImage: string;
  /** Accessible label for navigating to the next image in {@link ImageViewer}. */
  readonly nextImage: string;
  /** Formats the fallback thumbnail label for an untitled image in {@link ImageViewer}. */
  readonly imageFallback: (index: number) => string;
  /** Fallback noun used when downloading an untitled image in {@link ImageViewer}. */
  readonly imageFallbackWord: string;
  /** Fallback text inside {@link MediaCard} when a media URL is unsafe. */
  readonly unavailableMedia: string;
  /** Formats the play button `aria-label` for a video or audio {@link MediaCard}. */
  readonly playItem: (title: string) => string;
  /** Formats the pause button `aria-label` for a video or audio {@link MediaCard}. */
  readonly pauseItem: (title: string) => string;
  /** Formats the open button `aria-label` for a {@link MediaCard}. */
  readonly openItem: (title: string) => string;
  /** Formats the selection checkbox label for a {@link MediaCard}. */
  readonly selectItem: (title: string) => string;
  /** Default empty-state title in {@link AssetGrid}. */
  readonly noAssetsTitle: string;
  /** Default empty-state description in {@link AssetGrid}. */
  readonly noAssetsDescription: string;
}

/** Localized copy for system telemetry strip and hardware cards. */
export interface PelenUiSystemMessages {
  /** Accessible label for a clickable {@link SystemStatusStrip} before telemetry arrives. */
  readonly loadingTelemetry: string;
  /** Label for CPU telemetry. */
  readonly cpu: string;
  /** Label for RAM telemetry. */
  readonly ram: string;
  /** Label for GPU telemetry. */
  readonly gpu: string;
  /** Label for disk telemetry in {@link SystemStatusStrip}. */
  readonly disk: string;
  /** Default card title for {@link RamCard}. */
  readonly memoryTitle: string;
  /** Default card title for {@link DiskCard}. */
  readonly storageTitle: string;
  /** Formats the CPU core count label in {@link CpuCard}. */
  readonly cores: (count: number) => string;
  /** Label for CPU load average in {@link CpuCard}. */
  readonly loadAvg: string;
  /** Empty-state text when no GPUs are present in {@link GpuCard}. */
  readonly noGpuDetected: string;
  /** Label for GPU video memory in {@link GpuCard}. */
  readonly vram: string;
  /** Formats the VRAM progressbar `aria-label` in {@link GpuCard}. */
  readonly vramUsageAria: (gpuName: string) => string;
  /** Prefix label for GPU temperature in {@link GpuCard}. */
  readonly tempPrefix: string;
  /** Prefix label for GPU fan speed in {@link GpuCard}. */
  readonly fanPrefix: string;
  /** Accessible label for the RAM usage progressbar in {@link RamCard}. */
  readonly memoryUsageAria: string;
  /** Label for cached memory in {@link RamCard}. */
  readonly cached: string;
  /** Label for free memory in {@link RamCard}. */
  readonly free: string;
  /** Label for swap memory in {@link RamCard}. */
  readonly swap: string;
  /** Accessible label for the swap usage progressbar in {@link RamCard}. */
  readonly swapUsageAria: string;
  /** Empty-state text when no storage mounts are present in {@link DiskCard}. */
  readonly noStorageMounts: string;
  /** Formats the disk usage progressbar `aria-label` in {@link DiskCard}. */
  readonly diskUsageAria: (mount: string) => string;
  /** Prefix for disk read throughput badges in {@link DiskCard}. */
  readonly readPrefix: string;
  /** Prefix for disk write throughput badges in {@link DiskCard}. */
  readonly writePrefix: string;
}

/** Localized copy for {@link EvalLab} top-level workspace chrome and shared evaluation controls. */
export interface PelenUiEvalMessages {
  /** Default heading for {@link EvalLab}. */
  readonly labTitle: string;
  /** Default title for the embedded Eval Copilot drawer and trigger. */
  readonly copilotTitle: string;
  /** Formats the accessible label for opening the Eval Copilot launcher. */
  readonly openCopilot: (title: string) => string;
  /** Default placeholder for the embedded Eval Copilot composer. */
  readonly copilotPlaceholder: string;
  /** Accessible label for the active dataset select in {@link EvalLab}. */
  readonly activeDataset: string;
  /** Placeholder for the dataset select in {@link EvalLab}. */
  readonly selectDataset: string;
  /** Refresh button label in {@link EvalLab}. */
  readonly refresh: string;
  /** Dismiss button label in {@link EvalLab} error banners. */
  readonly dismiss: string;
  /** Tab label for the Overview tab in {@link EvalLab}. */
  readonly tabOverview: string;
  /** Tab label for the Datasets tab in {@link EvalLab}. */
  readonly tabDatasets: string;
  /** Tab label for the Scorers tab in {@link EvalLab}. */
  readonly tabScorers: string;
  /** Tab label for the Runs tab in {@link EvalLab}. */
  readonly tabRuns: string;
  /** Tab label for the Compare tab in {@link EvalLab}. */
  readonly tabCompare: string;
  /** Accessible label for the scorer checks list. */
  readonly scorerChecks: string;
  /** Label of the button that opens the source code of a scorer. */
  readonly scorerSource: string;
  /** Formats the accessible label of that button; starts with the visible label. */
  readonly scorerSourceOf: (name: string) => string;
  /** Badge for source code from the host application. */
  readonly scorerSourceApp: string;
  /** Badge for source code of a built-in scorer. */
  readonly scorerSourceBuiltin: string;
  /** Hint that the source code can only be read. */
  readonly scorerSourceReadOnly: string;
  /** Message shown when the source code could not be loaded. */
  readonly scorerSourceFailed: string;
  /** Label of the button that loads the source code again. */
  readonly scorerSourceRetry: string;
  /** Badge on a run result whose scorer source is different today. */
  readonly scorerSourceChanged: string;
  /** Formats the reset-to-default button `aria-label` for a scorer parameter. */
  readonly resetParameterToDefault: (label: string) => string;
}

/** Localized copy for {@link VoiceSettingsCard}. */
export interface PelenUiVoiceMessages {
  /** Card title for {@link VoiceSettingsCard}. */
  readonly title: string;
  /** Card description for {@link VoiceSettingsCard}. */
  readonly description: string;
  /** Accessible label for the 3-mode voice selector. */
  readonly modeSelectorLabel: string;
  /** Mode label for Browser Web Speech API. */
  readonly modeBrowserLabel: string;
  /** Compact mode badge label for Browser Web Speech API. */
  readonly modeBrowserShort: string;
  /** Short helper description for Browser Web Speech API mode. */
  readonly modeBrowserDescription: string;
  /** Mode label for Provider API (Server) transcription. */
  readonly modeProviderLabel: string;
  /** Compact mode badge label for Provider API (Server) transcription. */
  readonly modeProviderShort: string;
  /** Short helper description for Provider API (Server) mode. */
  readonly modeProviderDescription: string;
  /** Mode label for Local in Browser (WebGPU / ONNX) transcription. */
  readonly modeLocalLabel: string;
  /** Compact mode badge label for Local in Browser (WebGPU / ONNX) transcription. */
  readonly modeLocalShort: string;
  /** Short helper description for Local in Browser (WebGPU) mode. */
  readonly modeLocalDescription: string;
  /** Alert title shown when automatic voice mode fallback is active. */
  readonly fallbackActiveTitle: string;
  /** Label for browser compatibility status in Option 1. */
  readonly browserSupportLabel: string;
  /** Status badge text when Web Speech API is supported. */
  readonly supported: string;
  /** Status badge text when Web Speech API is unsupported. */
  readonly unsupported: string;
  /** Select label for speech recognition language in Option 1. */
  readonly languageLabel: string;
  /** Label for microphone permission row in Option 1. */
  readonly microphonePermissionLabel: string;
  /** Microphone permission badge for `"granted"`. */
  readonly permissionGranted: string;
  /** Microphone permission badge for `"denied"`. */
  readonly permissionDenied: string;
  /** Microphone permission badge for `"prompt"`. */
  readonly permissionPrompt: string;
  /** Microphone permission badge for `"unknown"`. */
  readonly permissionUnknown: string;
  /** Button label to request microphone access. */
  readonly checkAllowMicrophone: string;
  /** Button label to re-check microphone permission when already granted. */
  readonly recheckMicrophone: string;
  /** Loading button label while checking microphone permission. */
  readonly checkingMicrophone: string;
  /** Section heading for Chrome on-device SODA controls. */
  readonly onDeviceSectionTitle: string;
  /** Switch label for Chrome on-device SODA (`processLocally`). */
  readonly onDeviceOnlyLabel: string;
  /** Badge text when Chrome SODA language pack is installed. */
  readonly onDeviceAvailable: string;
  /** Badge text when Chrome SODA language pack can be downloaded. */
  readonly onDeviceDownloadable: string;
  /** Badge text while Chrome SODA language pack is downloading. */
  readonly onDeviceDownloading: string;
  /** Badge text when Chrome SODA language pack is unavailable. */
  readonly onDeviceUnavailable: string;
  /** Button label to trigger Chrome SODA language pack installation. */
  readonly installLanguagePack: string;
  /** Loading button label while installing Chrome SODA language pack. */
  readonly installingLanguagePack: string;
  /** Helper note shown when the browser lacks Chrome on-device SODA APIs. */
  readonly onDeviceUnsupportedNote: string;
  /** Empty-state heading when server-side voice settings are absent. */
  readonly providerNotConfiguredTitle: string;
  /** Empty-state description when server-side voice settings are absent. */
  readonly providerNotConfiguredDescription: string;
  /** Heading for active server-side transcription route in Option 2. */
  readonly activeVoiceRouteLabel: string;
  /** Fallback text when no server-side transcription route is ready. */
  readonly noReadyVoiceRoute: string;
  /** Badge label when a persisted server-side Voice Override is active. */
  readonly voiceSourceOverride: string;
  /** Badge label when server-side transcription follows Deployment Defaults. */
  readonly voiceSourceDefaults: string;
  /** Section heading for STT-capable providers list in Option 2. */
  readonly sttProvidersLabel: string;
  /** Status badge when a server STT provider has credentials configured. */
  readonly configuredBadge: string;
  /** Status badge when a server STT provider lacks credentials. */
  readonly notConfiguredBadge: string;
  /** Helper note explaining why non-STT providers such as Anthropic are excluded. */
  readonly unsupportedProvidersNote: string;
  /** Badge shown on chat providers without a speech-to-text API. */
  readonly unsupportedSttBadge: string;
  /** Section heading for the server STT model selector in Option 2. */
  readonly sttModelsLabel: string;
  /** Accessible label for the STT provider tab list in Option 2. */
  readonly sttProvidersTabsLabel: string;
  /** Search field label for filtering server STT models in Option 2. */
  readonly searchSttModels: string;
  /** Search field placeholder for filtering server STT models in Option 2. */
  readonly filterSttModelsPlaceholder: string;
  /** Empty-state text when no server STT models match the current search filter. */
  readonly noSttModelsMatch: string;
  /** Formats the model count summary shown for a provider tab in Option 2. */
  readonly sttModelsCount: (count: number) => string;
  /** Badge marking a provider's default STT model. */
  readonly defaultModelBadge: string;
  /** Empty-state text when no server STT models exist in the catalog. */
  readonly noSttModels: string;
  /** Save button label for server-side Voice Override in Option 2. */
  readonly saveVoiceOverride: string;
  /** Reset button label for server-side Voice Override in Option 2. */
  readonly resetVoiceOverride: string;
  /** Helper note when `voiceSettings.editable` is `false`. */
  readonly readOnlyVoiceNotice: string;
  /** Error alert title when saving or resetting server voice settings fails. */
  readonly voiceUpdateErrorTitle: string;
  /** Error alert description when saving or resetting server voice settings fails. */
  readonly voiceUpdateErrorDescription: string;
  /** Section heading for WebGPU/WASM runtime readiness in Option 3. */
  readonly runtimeStatusLabel: string;
  /** Status text while probing browser WebGPU support. */
  readonly runtimeChecking: string;
  /** Badge label when a WebGPU adapter is available. */
  readonly runtimeWebGpuReady: string;
  /** Badge label when local inference falls back to WASM CPU execution. */
  readonly runtimeWasmFallback: string;
  /** Badge label when neither WebGPU nor WASM is available. */
  readonly runtimeUnsupported: string;
  /** Section heading for downloadable local models in Option 3. */
  readonly localModelsLabel: string;
  /** Badge highlighting the recommended local model (NVIDIA Parakeet TDT 0.6B v2 INT8). */
  readonly recommendedBadge: string;
  /** Badge indicating the currently selected local model. */
  readonly activeModelBadge: string;
  /** Badge indicating a model's files are fully cached in browser storage. */
  readonly installedBadge: string;
  /** Button label to download a local model. */
  readonly downloadModel: string;
  /** Button label to abort an active local model download. */
  readonly cancelDownload: string;
  /** Button label to select a downloaded local model as active. */
  readonly useModel: string;
  /** Button label to remove cached files for a local model. */
  readonly deleteCache: string;
  /** Formats the progress bar label while downloading a local model. */
  readonly downloadingProgress: (label: string) => string;
  /** Language badge for multilingual local models. */
  readonly multilingualBadge: string;
  /** Language badge for English-only local models. */
  readonly englishBadge: string;
  /** Error alert title when a local model download or cache operation fails. */
  readonly localActionErrorTitle: string;
  /** Section heading for Voice Activity Detection (VAD) controls in {@link VoiceSettingsCard}. */
  readonly vadSectionTitle: string;
  /** Switch label to enable or disable continuous Voice Activity Detection (VAD). */
  readonly vadEnabledLabel: string;
  /** Helper description for the Voice Activity Detection (VAD) toggle. */
  readonly vadEnabledDescription: string;
  /** Switch label to show or hide the floating {@link FloatingVadButton}. */
  readonly vadFloatingButtonLabel: string;
  /** Helper description for the floating VAD button toggle. */
  readonly vadFloatingButtonDescription: string;
  /** Select label for choosing the default {@link FloatingVadButton} anchor position. */
  readonly vadFloatingPositionLabel: string;
  /** Position option placing {@link FloatingVadButton} in the bottom-left corner. */
  readonly vadPositionBottomLeft: string;
  /** Position option placing {@link FloatingVadButton} above the floating chat bubble. */
  readonly vadPositionAboveChat: string;
  /** Row label for the global VAD toggle keyboard shortcut. */
  readonly vadShortcutLabel: string;
  /** Helper description explaining that the shortcut works even when the floating button is hidden. */
  readonly vadShortcutDescription: string;
  /** Prompt shown while capturing a new VAD keyboard shortcut. */
  readonly vadShortcutPressKeys: string;
  /** Button label to start recording a new VAD keyboard shortcut. */
  readonly vadShortcutChange: string;
  /** Button label to clear or disable the VAD keyboard shortcut. */
  readonly vadShortcutClear: string;
  /** Button label to restore the default VAD keyboard shortcut. */
  readonly vadShortcutReset: string;
  /** Fallback text when no VAD keyboard shortcut is configured. */
  readonly vadShortcutNone: string;
}

/** Localized copy for {@link ChatSettingsPanel}. */
export interface PelenUiChatSettingsMessages {
  /** Card title for {@link ChatSettingsPanel}. */
  readonly title: string;
  /** Card description for {@link ChatSettingsPanel}. */
  readonly description: string;
  /** Switch label for showing the floating chat launcher button. */
  readonly floatingButtonLabel: string;
  /** Helper description for the floating chat button toggle. */
  readonly floatingButtonDescription: string;
  /** Switch label for enabling file attachment uploads in chat. */
  readonly attachmentsLabel: string;
  /** Helper description for the file uploads toggle. */
  readonly attachmentsDescription: string;
  /** Switch label for enabling speech-to-text input in chat. */
  readonly sttLabel: string;
  /** Helper description for the speech-to-text toggle. */
  readonly sttDescription: string;
}

/**
 * Localized copy for {@link AiCapabilityCard}; most entries are formatted per AI Capability. The chat
 * ladder and the chat model picker keep their {@link PelenUiAiSettingsMessages} copy.
 */
export interface PelenUiAiCapabilityMessages {
  /** Formats the default card title. */
  readonly title: (capability: AiCapability) => string;
  /** Formats the default card description. */
  readonly description: (capability: AiCapability) => string;
  /** Formats the label of the route that currently serves the capability. */
  readonly activeRoute: (capability: AiCapability) => string;
  /** Formats the text shown when no route is ready. */
  readonly noActiveRoute: (capability: AiCapability) => string;
  /** Badge label when a saved ladder is active. */
  readonly sourceSavedLadder: string;
  /** Formats the heading of the provider availability list. */
  readonly providerStatus: (capability: AiCapability) => string;
  /** Formats the accessible label of the provider tab list. */
  readonly providerTabs: (capability: AiCapability) => string;
  /** Formats the heading and accessible label of the model choices. */
  readonly models: (capability: AiCapability) => string;
  /** Formats the label of the model search field. */
  readonly searchModels: (capability: AiCapability) => string;
  /** Formats the text shown when no provider has a model for the capability. */
  readonly noModels: (capability: AiCapability) => string;
  /** Formats the text shown when no model matches the search. */
  readonly noModelsMatch: (capability: AiCapability) => string;
  /** Formats the number of models shown for a provider. */
  readonly modelsCount: (count: number) => string;
  /** Formats the accessible label of the button that checks a provider for new models. */
  readonly refreshModels: (capability: AiCapability, provider: string) => string;
  /** Formats the label of the button that saves the picked model. */
  readonly saveModel: (capability: AiCapability) => string;
  /** Formats the label of the button that returns to the deployment ladder. */
  readonly resetModel: (capability: AiCapability) => string;
  /** Formats the notice shown when the model cannot be changed. */
  readonly readOnly: (capability: AiCapability) => string;
  /** Badge label for a local model that its server has not loaded into memory. */
  readonly notLoaded: string;
  /** Formats the badge with the vector length of an embedding model. */
  readonly dimensions: (count: number) => string;
  /** Title of the confirmation shown before the Embedding Space changes. */
  readonly reindexTitle: string;
  /** Formats the explanation shown before the Embedding Space changes. */
  readonly reindexDescription: (model: string) => string;
  /** Label of the button that confirms the new Embedding Space. */
  readonly reindexConfirm: string;
  /** Error shown when the steps of an embedding ladder do not share one Embedding Space. */
  readonly mixedSpaces: string;
  /** Formats the title shown when the server does not expose the capability. */
  readonly unavailableTitle: (capability: AiCapability) => string;
  /** Formats the explanation shown when the server does not expose the capability. */
  readonly unavailableDescription: (capability: AiCapability) => string;
  /** Formats the heading of the embedded ladder section. */
  readonly ladderTitle: (capability: AiLadderCapability) => string;
  /** Formats the accessible label of the route list. */
  readonly ladderRoutes: (capability: AiLadderCapability) => string;
  /** Ladder summary shown while a pinned model bypasses the ladder. */
  readonly ladderPaused: string;
  /** Ladder summary shown when the ladder has no active steps. */
  readonly ladderEmpty: string;
  /** Formats the notice inside the transcription ladder while a Voice Override bypasses it. */
  readonly voicePinnedNotice: (model: string) => string;
  /** Formats the label of the button that opens the add-step form. */
  readonly addStep: (capability: AiLadderCapability) => string;
  /** Formats the label of the button that saves the ladder. */
  readonly saveLadder: (capability: AiLadderCapability) => string;
  /** Formats the label of the button that discards ladder changes. */
  readonly discardLadder: (capability: AiLadderCapability) => string;
  /** Formats the label of the button that resets the ladder. */
  readonly resetLadder: (capability: AiLadderCapability) => string;
}

/** Complete `@pelen/kit/ui` localization message catalog grouped by UI domain. */
export interface PelenUiMessages {
  /** Copy for UI Primitives. */
  readonly primitives: PelenUiPrimitivesMessages;
  /** Copy for {@link ThemeSwitcher}. */
  readonly theme: PelenUiThemeMessages;
  /** Copy for {@link AppShell}, {@link MobileTopbar}, and {@link SidebarNav}. */
  readonly shell: PelenUiShellMessages;
  /** Copy for chat components. */
  readonly chat: PelenUiChatMessages;
  /** Copy for {@link ChatSettingsPanel}. */
  readonly chatSettings: PelenUiChatSettingsMessages;
  /** Copy for AI Settings components. */
  readonly aiSettings: PelenUiAiSettingsMessages;
  /** Copy for {@link AiCapabilityCard}. */
  readonly aiCapabilities: PelenUiAiCapabilityMessages;
  /** Copy for {@link VoiceSettingsCard}. */
  readonly voice: PelenUiVoiceMessages;
  /** Copy for usage and cost components. */
  readonly usage: PelenUiUsageMessages;
  /** Copy for {@link CodeBlock}. */
  readonly code: PelenUiCodeMessages;
  /** Copy for data visualization and sequence components. */
  readonly data: PelenUiDataMessages;
  /** Copy for media playback, viewer, and grid components. */
  readonly media: PelenUiMediaMessages;
  /** Copy for system telemetry components. */
  readonly system: PelenUiSystemMessages;
  /** Copy for {@link EvalLab} chrome and shared evaluation controls. */
  readonly eval: PelenUiEvalMessages;
}

/** Partial override dictionary accepted by {@link PelenUiProvider} and {@link getPelenUiMessages}. */
export type PelenUiMessagesOverrides = {
  readonly [Section in keyof PelenUiMessages]?: Partial<PelenUiMessages[Section]>;
};

/** Reactive UI localization context returned by {@link usePelenUi}. */
export interface PelenUiContextValue {
  /** Reactive getter returning the active BCP-47 locale tag (defaults to `"en"`). */
  readonly locale: () => string;
  /**
   * Reactive getter returning the explicit BCP-47 locale tag for `Intl` formatters,
   * or `undefined` when no explicit `locale` prop was supplied by a {@link PelenUiProvider}.
   */
  readonly formatLocale: () => string | undefined;
  /** Reactive getter returning the merged UI message dictionary for the active locale. */
  readonly messages: () => PelenUiMessages;
}

/** Props for {@link PelenUiProvider}. */
export interface PelenUiProviderProps {
  /**
   * Active BCP-47 locale tag (for example `"en"`, `"de"`, `"de-DE"`, or `"fr"`).
   * Built-in dictionaries ship for `"en"` and `"de"`; regional subtags inherit their
   * primary language, and other locales fall back to `"en"` until overridden via `messages`.
   * Reactive: changing this prop updates all descendant `@pelen/kit/ui` components live.
   * @default "en"
   */
  locale?: PelenUiLocale;
  /**
   * Optional partial message overrides merged on top of the active locale dictionary.
   * Reactive: changing this prop updates all descendant `@pelen/kit/ui` components live.
   */
  messages?: PelenUiMessagesOverrides;
  /** Subtree that reads the Pelen UI localization context. */
  children: JSX.Element;
}
