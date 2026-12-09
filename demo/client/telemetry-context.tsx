import { createSystemTelemetry, type SystemTelemetryController } from "@pelen/kit/ui";
import { createContext, useContext, type ParentProps } from "solid-js";
import { systemClient } from "./trpc.js";

const TelemetryContext = createContext<SystemTelemetryController>();

export function TelemetryProvider(props: ParentProps) {
  const telemetry = createSystemTelemetry({
    client: systemClient,
    historyLength: 60,
  });
  return <TelemetryContext.Provider value={telemetry}>{props.children}</TelemetryContext.Provider>;
}

export function useDemoTelemetry(): SystemTelemetryController {
  const context = useContext(TelemetryContext);
  if (!context) {
    throw new Error("TelemetryProvider is missing.");
  }
  return context;
}
