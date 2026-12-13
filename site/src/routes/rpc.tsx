import markdown from "../../content/rpc.md?raw";
import { DocPage } from "../docs/doc-page";

export function Rpc() {
  return <DocPage markdown={markdown} docPath="docs/rpc.md" api={["rpc", "rpc-server"]} eyebrow="Entry Point · @pelen/kit/rpc" />;
}
