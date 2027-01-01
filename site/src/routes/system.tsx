import markdown from "../../content/system.md?raw";
import { DocPage } from "../docs/doc-page";
import { DemoSystemTelemetry } from "../registry/previews/index";

export function System() {
  return (
    <DocPage
      markdown={markdown}
      docPath="docs/system.md"
      api={["system", "system-server", "system-native"]}
      eyebrow="Reference · @pelen/kit/system"
      wide
    >
      <DemoSystemTelemetry />
    </DocPage>
  );
}
