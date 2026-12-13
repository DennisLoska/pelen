import { A } from "@solidjs/router";
import { Badge } from "@pelen/kit/ui";
import { Show } from "solid-js";
import { assetUrl, PELEN_VERSION } from "./site";

export function SiteBrand(props: { showVersion?: boolean }) {
  return (
    <A href="/" class="site-brand" aria-label="pelen home">
      <img src={assetUrl("images/pelen-mark.svg")} width={28} height={28} alt="" />
      <span>pelen</span>
      <Show when={props.showVersion}>
        <Badge variant="outline" class="ml-1 text-[10px] tracking-normal">
          v{PELEN_VERSION}
        </Badge>
      </Show>
    </A>
  );
}
