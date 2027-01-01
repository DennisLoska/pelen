/**
 * SolidJS UI kit: accessible UI Primitives, the App Shell, Theme Switcher, Icon Catalog, chat, AI Settings, system telemetry, evaluation, data and media components.
 *
 * Components are built on `solid-js` 1.9 and `@kobalte/core`, and style themselves with Tailwind v4 utilities over Semantic Tokens.
 * Install the Optional Peers `solid-js`, `@kobalte/core`, `clsx`, `tailwind-merge` and `class-variance-authority`, then import
 * `@pelen/kit/themes/tailwind.css` followed by `@pelen/kit/ui/tailwind.css` in your Tailwind entry stylesheet.
 *
 * @packageDocumentation
 */

export { cn, type ClassValue } from "./cn.js";
export {
  PELEN_UI_MESSAGES_DE,
  PELEN_UI_MESSAGES_EN,
  PelenUiProvider,
  getPelenUiMessages,
  usePelenUi,
  type PelenUiAiCapabilityMessages,
  type PelenUiAiSettingsMessages,
  type PelenUiBuiltInLocale,
  type PelenUiChatMessages,
  type PelenUiChatSettingsMessages,
  type PelenUiCodeMessages,
  type PelenUiContextValue,
  type PelenUiDataMessages,
  type PelenUiEvalMessages,
  type PelenUiLocale,
  type PelenUiMediaMessages,
  type PelenUiMessages,
  type PelenUiMessagesOverrides,
  type PelenUiPrimitivesMessages,
  type PelenUiProviderProps,
  type PelenUiShellMessages,
  type PelenUiSystemMessages,
  type PelenUiThemeMessages,
  type PelenUiUsageMessages,
  type PelenUiVoiceMessages,
} from "./i18n/index.js";
export {
  PelenApiProvider,
  pelenEndpoints,
  usePelenApi,
  type PelenApiContextValue,
  type PelenApiProviderProps,
  type PelenEndpoints,
} from "./api/pelen-api.js";
export * from "./icons.js";
export { createTheme, type ThemeController } from "./theme/create-theme.js";
export {
  ThemeSwitcher,
  type ThemeSwitcherMode,
  type ThemeSwitcherProps,
} from "./theme/theme-switcher.js";
export { Alert, AlertDescription, AlertTitle } from "./primitives/alert.js";
export type { AlertDescriptionProps, AlertProps, AlertTitleProps } from "./primitives/alert.js";
export { Badge, badgeVariants, type BadgeProps } from "./primitives/badge.js";
export { Button, buttonVariants, type ButtonProps } from "./primitives/button.js";
export {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "./primitives/card.js";
export type {
  CardContentProps,
  CardDescriptionProps,
  CardFooterProps,
  CardHeaderProps,
  CardProps,
  CardTitleProps,
} from "./primitives/card.js";
export { Checkbox, type CheckboxProps } from "./primitives/checkbox.js";
export {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "./primitives/collapsible.js";
export type {
  CollapsibleContentProps,
  CollapsibleProps,
  CollapsibleTriggerProps,
} from "./primitives/collapsible.js";
export { ColorInput, type ColorInputProps } from "./primitives/color-input.js";
export { Combobox, type ComboboxOption, type ComboboxProps } from "./primitives/combobox.js";
export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "./primitives/dialog.js";
export type {
  DialogCloseProps,
  DialogContentProps,
  DialogDescriptionProps,
  DialogFooterProps,
  DialogHeaderProps,
  DialogProps,
  DialogTitleProps,
  DialogTriggerProps,
} from "./primitives/dialog.js";
export {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuGroupLabel,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "./primitives/dropdown-menu.js";
export type {
  DropdownMenuCheckboxItemProps,
  DropdownMenuContentProps,
  DropdownMenuGroupLabelProps,
  DropdownMenuGroupProps,
  DropdownMenuItemProps,
  DropdownMenuLabelProps,
  DropdownMenuProps,
  DropdownMenuRadioGroupProps,
  DropdownMenuRadioItemProps,
  DropdownMenuSeparatorProps,
  DropdownMenuTriggerProps,
} from "./primitives/dropdown-menu.js";
export { EmptyState, type EmptyStateProps } from "./primitives/empty-state.js";
export { Field, type FieldProps, type FieldRenderProps } from "./primitives/field.js";
export {
  FileDropzone,
  FileInput,
  type FileDropzoneProps,
  type FileInputProps,
} from "./primitives/file-input.js";
export {
  Grid,
  type GridColumnCount,
  type GridColumns,
  type GridProps,
  type ResponsiveGridColumns,
} from "./primitives/grid.js";
export {
  HStack,
  VStack,
  type HStackProps,
  type StackAlign,
  type StackElement,
  type StackGap,
  type StackJustify,
  type VStackProps,
} from "./primitives/stack.js";
export {
  IconButton,
  type IconButtonProps,
  type IconButtonSize,
} from "./primitives/icon-button.js";
export { Input, type InputProps } from "./primitives/input.js";
export { Kbd, type KbdProps } from "./primitives/kbd.js";
export { Label, type LabelProps } from "./primitives/label.js";
export {
  DEFAULT_LANGUAGES,
  LanguagePicker,
  type LanguageOption,
  type LanguagePickerMode,
  type LanguagePickerProps,
  type LanguagePickerVariant,
} from "./primitives/language-picker.js";
export { Popover, PopoverContent, PopoverTrigger } from "./primitives/popover.js";
export type {
  PopoverContentProps,
  PopoverProps,
  PopoverTriggerProps,
} from "./primitives/popover.js";
export {
  ProgressBar,
  type ProgressBarProps,
  type ProgressSegment,
  type ProgressSize,
  type ProgressTone,
  type ProgressValueFormat,
  type ProgressValuePosition,
} from "./primitives/progress-bar.js";
export {
  RadioGroup,
  RadioGroupItem,
  RadioInput,
  type RadioGroupItemProps,
  type RadioGroupOrientation,
  type RadioGroupProps,
  type RadioInputProps,
} from "./primitives/radio-group.js";
export {
  ScrollArea,
  ScrollBar,
  type ScrollAreaOrientation,
  type ScrollAreaProps,
  type ScrollBarProps,
} from "./primitives/scroll-area.js";
export { Select, type SelectOption, type SelectProps } from "./primitives/select.js";
export { Divider, type DividerProps } from "./primitives/divider.js";
export {
  Sheet,
  SheetClose,
  SheetContent,
  SheetTitle,
  SheetTrigger,
} from "./primitives/sheet.js";
export type {
  SheetCloseProps,
  SheetContentProps,
  SheetProps,
  SheetTitleProps,
  SheetTriggerProps,
} from "./primitives/sheet.js";
export { Skeleton, type SkeletonProps } from "./primitives/skeleton.js";
export {
  RangeInput,
  Slider,
  type RangeInputProps,
  type SliderProps,
} from "./primitives/slider.js";
export { Spinner, type SpinnerProps } from "./primitives/spinner.js";
export { Switch, type SwitchProps } from "./primitives/switch.js";
export {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "./primitives/table.js";
export type {
  TableBodyProps,
  TableCaptionProps,
  TableCellProps,
  TableHeadProps,
  TableHeaderProps,
  TableProps,
  TableRowProps,
} from "./primitives/table.js";
export { Tabs, TabsContent, TabsList, TabsTrigger } from "./primitives/tabs.js";
export type {
  TabsContentProps,
  TabsListProps,
  TabsProps,
  TabsTriggerProps,
} from "./primitives/tabs.js";
export { Textarea, type TextareaProps } from "./primitives/textarea.js";
export {
  toast,
  Toaster,
  type ToasterPlacement,
  type ToasterProps,
  type ToastFn,
  type ToastOptions,
  type ToastVariant,
} from "./primitives/toast.js";
export { Tooltip, TooltipContent, TooltipTrigger } from "./primitives/tooltip.js";
export type {
  TooltipContentProps,
  TooltipProps,
  TooltipTriggerProps,
} from "./primitives/tooltip.js";
export {
  AppHeader,
  type AppHeaderProps,
} from "./shell/app-header.js";
export {
  AppShell,
  type AppShellLayout,
  type AppShellMobileNav,
  type AppShellProps,
} from "./shell/app-shell.js";
export {
  MobileBottomNav,
  type MobileBottomNavProps,
} from "./shell/mobile-bottom-nav.js";
export { MobileTopbar, type MobileTopbarProps } from "./shell/mobile-topbar.js";
export {
  PageHeader,
  type PageHeaderProps,
  type PageHeaderVariant,
} from "./shell/page-header.js";
export {
  clampSidebarWidth,
  Sidebar,
  useSidebar,
  type SidebarBreakpoint,
  type SidebarContextValue,
  type SidebarMode,
  type SidebarPopOutOptions,
  type SidebarProps,
  type SidebarSide,
} from "./shell/sidebar.js";
export {
  isNavItemActive,
  SidebarNav,
  type NavItem,
  type NavSection,
  type ShellLink,
  type ShellLinkProps,
  type SidebarNavProps,
} from "./shell/sidebar-nav.js";
export {
  TopNav,
  type TopNavProps,
  type TopNavVariant,
} from "./shell/top-nav.js";
export {
  createPelenChat,
  type ChatUploadOptions,
  type ChatUploads,
  type CreatePelenChatOptions,
  type PelenChat,
} from "./chat/create-pelen-chat.js";
export { Markdown, safeHref, type MarkdownProps } from "./chat/markdown.js";
export { ToolCallPill, type ToolCallPillProps } from "./chat/tool-call-pill.js";
export {
  ChatActivityIndicator,
  type ChatActivityIndicatorProps,
} from "./chat/chat-activity-indicator.js";
export {
  AttachmentStrip,
  formatBytes,
  type AttachmentStripProps,
  type ComposerAttachment,
} from "./chat/attachment-strip.js";
export {
  ChatComposer,
  formatElapsed,
  type ChatComposerProps,
  type ComposerVoice,
  type ComposerVoiceVad,
} from "./chat/chat-composer.js";
export {
  createVoiceRecorder,
  type VoiceRecorder,
  type VoiceRecorderOptions,
  type VoiceRecorderState,
} from "./chat/create-voice-recorder.js";
export {
  BrowserSpeechSettings,
  DEFAULT_LOCAL_MODEL_CACHE_NAME,
  DEFAULT_LOCAL_MODEL_DB_NAME,
  DEFAULT_VAD_SHORTCUT,
  DEFAULT_VOICE_LANGUAGES,
  DEFAULT_VOICE_MODE_STORAGE_KEY,
  FloatingVadButton,
  LOCAL_VOICE_MODELS,
  LocalVoiceModels,
  VAD_ATTACK_MS,
  VAD_FRAME_MS,
  VAD_HANGOVER_MS,
  VAD_MAX_UTTERANCE_MS,
  VAD_NOISE_WINDOW_MS,
  VAD_PRE_ROLL_MS,
  VadSettings,
  VoiceModeSelect,
  attachOnnxWorkerHandler,
  checkMicrophonePermission,
  checkOnDeviceSpeechAvailability,
  clearLocalModelCache,
  computePcmRms,
  computeRfftPowerSpectrum,
  createBrowserSpeechRecognizer,
  createCacheStorageModelStore,
  createDefaultModelStore,
  createIndexedDbModelStore,
  createLocalWebGpuEngine,
  createMelFilterbank,
  createMemoryModelStore,
  createVoiceActivityDetector,
  createVoiceController,
  createWorkerOnnxRuntime,
  decodeAudioBlobToPcm,
  decodeParakeetTokens,
  decodeWhisperTokens,
  defaultSpeechLanguage,
  deleteLocalModel,
  detectBrowserSpeechSupport,
  detectLocalVoiceRuntime,
  downloadLocalModel,
  encodePcmToWavBlob,
  extractParakeetLogMelFeatures,
  extractWhisperLogMelFeatures,
  formatVadShortcut,
  getLocalModelStatus,
  getLocalVoiceModel,
  installOnDeviceSpeechPack,
  loadOnnxRuntimeWeb,
  matchesVadShortcut,
  mixToMono,
  parseParakeetVocab,
  parseVadShortcut,
  parseWhisperTokenizer,
  pcmLevelToLoudness,
  requestMicrophonePermission,
  resamplePcm,
  runParakeetTdtGreedyDecode,
  runWhisperGreedyDecode,
  vadShortcutFromEvent,
  type BrowserSpeechEnv,
  type BrowserSpeechRecognizer,
  type BrowserSpeechRecognizerOptions,
  type BrowserSpeechSettingsProps,
  type BrowserSpeechSupport,
  type DownloadLocalModelOptions,
  type FloatingVadButtonProps,
  type FloatingVadPosition,
  type LocalModelCacheOptions,
  type LocalModelDownloadProgress,
  type LocalModelStatus,
  type LocalModelStore,
  type LocalTranscribeOptions,
  type LocalVoiceModel,
  type LocalVoiceModelArchitecture,
  type LocalVoiceModelFile,
  type LocalVoiceModelFileRole,
  type LocalVoiceModelsController,
  type LocalVoiceModelsOptions,
  type LocalVoiceModelsProps,
  type LocalVoiceRuntimeEnv,
  type LocalVoiceRuntimeInfo,
  type LocalWebGpuEngine,
  type LocalWebGpuEngineOptions,
  type LogMelSpectrogram,
  type MelFilterbankOptions,
  type MicrophonePermissionResult,
  type MicrophonePermissionState,
  type OnDeviceSpeechAvailability,
  type OnDeviceSpeechInstallResult,
  type OnDeviceSpeechOptions,
  type OnDeviceSpeechQuality,
  type OnDeviceSpeechSupport,
  type OnnxInferenceSessionLike,
  type OnnxInputMetadataLike,
  type OnnxRuntimeWebLike,
  type OnnxSessionCreateOptionsLike,
  type OnnxTensorDtype,
  type OnnxTensorLike,
  type OnnxWorkerLike,
  type OnnxWorkerScopeLike,
  type OnnxWorkerTensorPayload,
  type OpenVadMicrophone,
  type ParakeetFeatureOptions,
  type ParakeetTdtDecodeParams,
  type ParakeetTdtDecodeResult,
  type ParakeetTdtModelConfig,
  type ParakeetVocab,
  type ParsedVadShortcut,
  type SpeechRecognitionAlternativeLike,
  type SpeechRecognitionConstructorLike,
  type SpeechRecognitionErrorEventLike,
  type SpeechRecognitionInstanceLike,
  type SpeechRecognitionResultEventLike,
  type SpeechRecognitionResultLike,
  type VadEvent,
  type VadMicrophone,
  type VadMicrophoneEvents,
  type VadPhase,
  type VadSettingsField,
  type VadSettingsProps,
  type VoiceActivityDetector,
  type VoiceActivityDetectorOptions,
  type VoiceBrowserFamily,
  type VoiceController,
  type VoiceControllerOptions,
  type VoiceLanguageOption,
  type VoiceLevelState,
  type VoiceMode,
  type VoiceModeSelectProps,
  type VoiceModeSupport,
  type VoiceTranscribeAudioContext,
  type VoiceTranscriptionResult,
  type VoiceVadState,
  type WhisperDecodeParams,
  type WhisperFeatureOptions,
  type WhisperModelConfig,
  type WhisperTokenizer,
} from "./voice/index.js";
export { ChatMessage, type ChatMessageProps } from "./chat/chat-message.js";
export type {
  ChatRenderIds,
  ChatRenderAction,
  ChatRenderContext,
  ChatPartRenderer,
  ChatRendererMap,
  ChatMediaSegment,
  ChatRendererProps,
} from "./chat/chat-renderers.js";
export { ChatThread, type ChatThreadProps } from "./chat/chat-thread.js";
export {
  ChatSessionList,
  type ChatSessionAction,
  type ChatSessionListProps,
} from "./chat/chat-session-list.js";
export { ChatPanel, type ChatPanelProps } from "./chat/chat-panel.js";
export {
  ChatSettingsProvider,
  DEFAULT_CHAT_SETTINGS_STORAGE_KEY,
  createChatSettings,
  useChatSettings,
  type ChatSettingsController,
  type ChatSettingsProviderProps,
  type ChatSettingsState,
  type CreateChatSettingsOptions,
} from "./chat/chat-settings.js";
export {
  ChatPreferences,
  type ChatPreferenceField,
  type ChatPreferencesProps,
} from "./chat/chat-preferences.js";
export {
  ChatLauncher,
  type ChatLauncherPosition,
  type ChatLauncherProps,
} from "./chat/chat-launcher.js";
export {
  ChatSidebar,
  clampChatWidth,
  type ChatSidebarMode,
  type ChatSidebarProps,
} from "./chat/chat-sidebar.js";
export {
  createAiSettings,
  type AiModelEnabledResult,
  type AiSettingsController,
  type CreateAiSettingsOptions,
} from "./ai/create-ai-settings.js";
export type {
  AiCapabilityController,
  AiLadderFailure,
  AiLadderSaveOptions,
  AiLadderStep,
  AiLadderWriteOptions,
  AiLadderWriteResult,
} from "./ai/create-capability-settings.js";
export type { AiProviderDiscoveryState } from "./ai/create-model-discovery.js";
export {
  AiSettingsProvider,
  useAiSettings,
  type AiSettingsProviderProps,
} from "./ai/settings-context.js";
export { AiSettingsAlert, type AiSettingsAlertProps } from "./ai/ai-settings-alert.js";
export { CapabilityLabel, type CapabilityLabelProps } from "./ai/capability-label.js";
export type { CapabilityBlockProps } from "./ai/capability-block.js";
export { ActiveRoute, type ActiveRouteProps } from "./ai/active-route.js";
export { ModelPicker, type ModelPickerProps } from "./ai/model-picker.js";
export {
  FallbackLadderEditor,
  type FallbackLadderEditorProps,
} from "./ai/fallback-ladder-editor.js";
export {
  ProviderStatusList,
  type ProviderStatusField,
  type ProviderStatusListProps,
} from "./ai/provider-status-list.js";
export { ModelManager, type ModelManagerProps } from "./ai/model-manager.js";
export { formatCooldownTime } from "./ai/format-time.js";
export { formatCostUsd, formatTokenCount } from "./ai/format-usage.js";
export { CostBadge, type CostBadgeProps } from "./ai/cost-badge.js";
export {
  createUsageCost,
  type CreateUsageCostOptions,
  type UsageCostController,
  type UsageCostRange,
} from "./ai/create-usage-cost.js";
export { UsageAlert, type UsageAlertProps } from "./ai/usage-alert.js";
export { UsageBreakdown, type UsageBreakdownProps } from "./ai/usage-breakdown.js";
export { UsageBudget, type UsageBudgetProps } from "./ai/usage-budget.js";
export { UsageRangeSelect, type UsageRangeSelectProps } from "./ai/usage-range-select.js";
export { UsageSummary, type UsageSummaryProps } from "./ai/usage-summary.js";
export { CodeBlock, type CodeBlockProps } from "./code/code-block.js";
export {
  AudioPlayer,
  type AudioPlayerLayout,
  type AudioPlayerProps,
} from "./media/audio-player.js";
export { VideoPlayer, type VideoPlayerProps } from "./media/video-player.js";
export {
  ImageViewer,
  type ImageViewerItem,
  type ImageViewerProps,
} from "./media/image-viewer.js";
export {
  MediaCard,
  type MediaCardItem,
  type MediaCardProps,
  type MediaCardSection,
  type MediaCardSectionEntry,
} from "./media/media-card.js";
export { AssetGrid, type AssetGridProps } from "./media/asset-grid.js";
export {
  BarChart,
  type BarChartItem,
  type BarChartOrientation,
  type BarChartProps,
  type BarChartSeries,
  type BarChartThreshold,
} from "./data/bar-chart.js";
export {
  CompareBar,
  computeLineDiff,
  DiffView,
  type CompareBarProps,
  type DiffLine,
  type DiffLineKind,
  type DiffViewFormat,
  type DiffViewMode,
  type DiffViewProps,
} from "./data/diff-view.js";
export {
  MetricCard,
  type MetricCardDeltaTone,
  type MetricCardProps,
} from "./data/metric-card.js";
export {
  DataTable,
  type DataTableColumn,
  type DataTableDensity,
  type DataTableProps,
  type DataTableResponsiveMode,
  type DataTableSort,
  type DataTableSortDirection,
} from "./data/data-table.js";
export {
  SequenceCard,
  type SequenceCardProps,
} from "./sequence/sequence-card.js";
export type {
  SequenceGroup,
  SequenceMetricChip,
  SequenceOrientation,
  SequenceSnapshot,
  SequenceStep,
  SequenceTone,
} from "./sequence/types.js";
export {
  createSystemTelemetry,
  type CreateSystemTelemetryOptions,
  type SystemTelemetryController,
} from "./system/create-system-telemetry.js";
export {
  SystemStatusStrip,
  type SystemStatusStripProps,
  type SystemStatusStripVariant,
} from "./system/system-status-strip.js";
export {
  HardwareCard,
  Sparkline,
  type HardwareCardProps,
  type HardwareTone,
  type SparklineProps,
} from "./system/hardware-card.js";
export { CpuCard, type CpuCardProps } from "./system/cpu-card.js";
export { GpuCard, type GpuCardProps } from "./system/gpu-card.js";
export { RamCard, type RamCardProps } from "./system/ram-card.js";
export { DiskCard, type DiskCardProps } from "./system/disk-card.js";
export {
  createEvalLab,
  type CreateEvalLabOptions,
  type EvalLabController,
  type EvalLabTab,
} from "./eval/create-eval-lab.js";
export {
  EvalArtifactPreview,
  type EvalArtifactPreviewProps,
} from "./eval/eval-artifact-preview.js";
export {
  EvalHumanReviewForm,
  type EvalHumanReviewFormProps,
} from "./eval/eval-human-review-form.js";
export { EvalOverview, type EvalOverviewProps } from "./eval/eval-overview.js";
export {
  EvalCaseInspector,
  type EvalCaseInspectorProps,
} from "./eval/eval-case-inspector.js";
export {
  EvalRunLaunchDialog,
  type EvalRunLaunchDialogProps,
} from "./eval/eval-run-launch-dialog.js";
export {
  EvalDatasetWorkspace,
  type EvalDatasetWorkspaceProps,
} from "./eval/eval-dataset-workspace.js";
export {
  EvalScorerStudio,
  type EvalScorerStudioProps,
} from "./eval/eval-scorer-studio.js";
export {
  EvalRunWorkspace,
  type EvalRunWorkspaceProps,
} from "./eval/eval-run-workspace.js";
export {
  EvalCompareView,
  type EvalCompareViewProps,
} from "./eval/eval-compare-view.js";
export { EvalLab, type EvalLabProps } from "./eval/eval-lab.js";
