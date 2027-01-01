import type { JSX } from "solid-js";
import { usePelenUi } from "../i18n/index.js";
import { Badge } from "../primitives/badge.js";
import type { AiCapabilityController } from "./create-capability-settings.js";

/** Badge that tells whether the ladder in use was saved by the user or comes from the deployment. */
export function LadderSource(props: { settings: AiCapabilityController }): JSX.Element {
  const ui = usePelenUi();
  const saved = (): boolean => {
    const ladder = props.settings.state()?.ladder;
    return ladder !== undefined && ladder.saved !== null && !ladder.invalid;
  };
  return (
    <Badge variant={saved() ? "secondary" : "outline"}>
      {saved() ? ui.messages().aiCapabilities.sourceSavedLadder : ui.messages().aiSettings.sourceDefaults}
    </Badge>
  );
}
