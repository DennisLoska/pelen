import { cn } from "@pelen/kit/ui";
import { createUniqueId, type JSX } from "solid-js";
import "./diagrams.css";

export interface DiagramProps {
  class?: string;
  caption?: string;
}

/** End-to-end Pelen architecture: SolidJS UI -> SSE / tRPC -> Pelen Server -> Quota-Aware AI Router -> Providers. */
export function ArchitectureDiagram(props: DiagramProps): JSX.Element {
  const uid = createUniqueId();
  const arrowPrimary = `${uid}-primary`;
  const arrowOk = `${uid}-ok`;
  const arrowWarn = `${uid}-warn`;

  return (
    <figure class={cn("pelen-diagram", props.class)}>
      <div class="pelen-diagram-canvas">
        <svg
          viewBox="0 0 980 310"
          role="img"
          aria-label="End-to-end architecture: SolidJS UI streams over SSE or tRPC to createPelenServer, which routes through the quota-aware AI router with fallback ladder and cooldowns to OpenAI, Anthropic, Gemini, and OpenCode Go."
        >
          <defs>
            <marker id={arrowPrimary} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 1 1 L 9 5 L 1 9 z" fill="var(--primary)" />
            </marker>
            <marker id={arrowOk} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 1 1 L 9 5 L 1 9 z" fill="var(--success)" />
            </marker>
            <marker id={arrowWarn} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 1 1 L 9 5 L 1 9 z" fill="var(--warning)" />
            </marker>
          </defs>

          <g aria-hidden="true">
            {/* Column 1: Browser / Client */}
            <rect x="12" y="18" width="204" height="274" rx="12" class="dg-group" />
            <text x="26" y="40" class="dg-label">BROWSER · CLIENT</text>

            <rect x="24" y="56" width="180" height="72" rx="10" class="dg-box-accent" />
            <text x="36" y="80" class="dg-title">SolidJS UI</text>
            <text x="36" y="98" class="dg-mono">@pelen/kit/ui</text>
            <text x="36" y="115" class="dg-label">AppShell · Chat · Settings</text>

            <rect x="24" y="142" width="180" height="58" rx="10" class="dg-box" />
            <text x="36" y="165" class="dg-title">20 Themes</text>
            <text x="36" y="183" class="dg-mono">@pelen/kit/themes</text>

            <rect x="24" y="214" width="180" height="58" rx="10" class="dg-box" />
            <text x="36" y="237" class="dg-title">SSE &amp; tRPC Client</text>
            <text x="36" y="255" class="dg-mono">chat · rpc · eval · sys</text>

            {/* Wire 1 -> 2 */}
            <path d="M 216 155 L 292 155" class="dg-wire" />
            <path d="M 216 155 L 292 155" class="dg-flow" marker-end={`url(#${arrowPrimary})`} />
            <text x="254" y="140" text-anchor="middle" class="dg-mono">SSE / tRPC</text>
            <text x="254" y="175" text-anchor="middle" class="dg-label">/api/*</text>

            {/* Column 2: Pelen Server */}
            <rect x="296" y="18" width="206" height="274" rx="12" class="dg-group" />
            <text x="310" y="40" class="dg-label">FETCH SERVER · WEB CORE</text>

            <rect x="308" y="56" width="182" height="100" rx="10" class="dg-box-accent" />
            <text x="320" y="80" class="dg-title">createPelenServer</text>
            <text x="320" y="98" class="dg-mono">@pelen/kit/server</text>
            <text x="320" y="118" class="dg-label">Origin Guard · authorize</text>
            <text x="320" y="136" class="dg-label">chat · settings · eval</text>

            <rect x="308" y="172" width="182" height="100" rx="10" class="dg-box" />
            <text x="320" y="196" class="dg-title">DB-Agnostic Seams</text>
            <text x="320" y="214" class="dg-mono">Store interfaces</text>
            <text x="320" y="234" class="dg-label">Sessions · Attachments</text>
            <text x="320" y="252" class="dg-label">Cooldowns · Usage Ledger</text>

            {/* Wire 2 -> 3 */}
            <path d="M 502 155 L 558 155" class="dg-wire" />
            <path d="M 502 155 L 558 155" class="dg-flow" marker-end={`url(#${arrowPrimary})`} />
            <text x="530" y="140" text-anchor="middle" class="dg-mono">stream</text>

            {/* Column 3: Quota-Aware AI Router */}
            <rect x="562" y="50" width="188" height="210" rx="12" class="dg-box-accent" />
            <circle cx="580" cy="74" r="4" class="dg-pulse-primary" />
            <text x="592" y="78" class="dg-title">AI Router</text>
            <text x="576" y="97" class="dg-mono">@pelen/kit/ai</text>

            <rect x="576" y="112" width="160" height="42" rx="7" class="dg-box" />
            <text x="586" y="130" class="dg-title" style="font-size:11.5px">Fallback Ladder</text>
            <text x="586" y="145" class="dg-label">Ordered routes</text>

            <rect x="576" y="162" width="160" height="42" rx="7" class="dg-box-warn" />
            <text x="586" y="180" class="dg-title" style="font-size:11.5px">Quota Cooldowns</text>
            <text x="586" y="195" class="dg-label">Skip 429s until reset</text>

            <rect x="576" y="212" width="160" height="34" rx="7" class="dg-box" />
            <text x="586" y="233" class="dg-label">Tools · Prompts · Budgets</text>

            {/* Wires 3 -> Providers */}
            <path d="M 750 118 C 778 118, 778 54, 804 54" class="dg-wire" />
            <path d="M 750 118 C 778 118, 778 54, 804 54" class="dg-flow-warn" marker-end={`url(#${arrowWarn})`} />

            <path d="M 750 144 C 778 144, 778 120, 804 120" class="dg-wire" />
            <path d="M 750 144 C 778 144, 778 120, 804 120" class="dg-flow-ok" marker-end={`url(#${arrowOk})`} />

            <path d="M 750 174 C 778 174, 778 186, 804 186" class="dg-wire" />
            <path d="M 750 196 C 778 196, 778 252, 804 252" class="dg-wire" />

            {/* Column 4: Providers */}
            <rect x="808" y="28" width="158" height="52" rx="9" class="dg-box-warn" />
            <circle cx="822" cy="48" r="3.5" class="dg-pulse-warn" />
            <text x="832" y="52" class="dg-title" style="font-size:12px">1. OpenAI</text>
            <text x="820" y="70" class="dg-pill-warn">429 · cooldown 30s</text>

            <rect x="808" y="94" width="158" height="52" rx="9" class="dg-box-ok" />
            <circle cx="822" cy="114" r="3.5" class="dg-pulse" />
            <text x="832" y="118" class="dg-title" style="font-size:12px">2. Anthropic</text>
            <text x="820" y="136" class="dg-pill-ok">200 OK · streaming</text>

            <rect x="808" y="160" width="158" height="52" rx="9" class="dg-box" />
            <text x="820" y="183" class="dg-title" style="font-size:12px">3. Gemini</text>
            <text x="820" y="200" class="dg-label">standby fallback</text>

            <rect x="808" y="226" width="158" height="52" rx="9" class="dg-box" />
            <text x="820" y="249" class="dg-title" style="font-size:12px">4. OpenCode Go</text>
            <text x="820" y="266" class="dg-label">or local LM Studio</text>
          </g>
        </svg>
      </div>
      <figcaption class="pelen-diagram-caption">
        {props.caption ??
          "Every layer ships from one package with strict boundaries: server entry points never pull SolidJS, and UI entry points never see provider API keys."}
      </figcaption>
    </figure>
  );
}

export interface FallbackDiagramProps extends DiagramProps {
  /** Renders a larger, simplified fallback overview suited for compact landing panels. */
  simplified?: boolean;
}

/** Animated fallback ladder failover & cooldown skip diagram for AI router docs and landing page. */
export function FallbackLadderDiagram(props: FallbackDiagramProps): JSX.Element {
  const uid = createUniqueId();
  const arrowOk = `${uid}-ok`;
  const arrowWarn = `${uid}-warn`;
  const arrowPrimary = `${uid}-primary`;

  if (props.simplified) {
    return (
      <figure class={cn("pelen-diagram", props.class)}>
        <div class="pelen-diagram-canvas pelen-diagram-canvas--hero">
          <svg
            viewBox="0 0 640 276"
            role="img"
            aria-label="Fallback ladder flow: router.stream tries OpenAI first; if OpenAI is unavailable or times out, Pelen puts it in cooldown and automatically falls back to Anthropic to stream the reply with zero drop, while subsequent requests skip straight to Anthropic during cooldown."
          >
            <defs>
              <marker id={arrowOk} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                <path d="M 1 1 L 9 5 L 1 9 z" fill="var(--success)" />
              </marker>
              <marker id={arrowWarn} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                <path d="M 1 1 L 9 5 L 1 9 z" fill="var(--warning)" />
              </marker>
              <marker id={arrowPrimary} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                <path d="M 1 1 L 9 5 L 1 9 z" fill="var(--primary)" />
              </marker>
            </defs>

            <g aria-hidden="true">
              {/* Request node */}
              <rect x="12" y="96" width="136" height="74" rx="11" class="dg-box-accent" />
              <text x="26" y="127" class="dg-title" style="font-size:13.5px">router.stream()</text>
              <text x="26" y="148" class="dg-label" style="font-size:11.5px">Prompt + tools</text>

              {/* Wire to Step 1 */}
              <path d="M 148 114 C 178 114, 184 64, 214 64" class="dg-wire" />
              <path d="M 148 114 C 178 114, 184 64, 214 64" class="dg-flow-warn" marker-end={`url(#${arrowWarn})`} />
              <text x="150" y="62" class="dg-pill-warn" style="font-size:11px">try #1</text>

              {/* Step 1 box */}
              <rect x="218" y="18" width="218" height="90" rx="11" class="dg-box-warn" />
              <circle cx="236" cy="44" r="4.5" class="dg-pulse-warn" />
              <text x="250" y="49" class="dg-title" style="font-size:14px">1. openai</text>
              <text x="234" y="69" class="dg-mono" style="font-size:11.5px">gpt-6-luna</text>
              <text x="234" y="90" class="dg-pill-warn" style="font-size:11px">Unavailable or timeout</text>

              {/* Failover arc Step 1 -> Step 2 */}
              <path d="M 436 64 C 472 64, 472 174, 438 174" class="dg-wire" />
              <path d="M 436 64 C 472 64, 472 174, 438 174" class="dg-flow-ok" marker-end={`url(#${arrowOk})`} />
              <text x="480" y="116" class="dg-label" style="font-size:11.5px">auto</text>
              <text x="480" y="131" class="dg-label" style="font-size:11.5px">fallback</text>

              {/* Direct bypass wire during cooldown */}
              <path d="M 148 152 C 176 218, 192 204, 214 204" class="dg-wire" />
              <path d="M 148 152 C 176 218, 192 204, 214 204" class="dg-flow" marker-end={`url(#${arrowPrimary})`} />
              <text x="218" y="254" class="dg-mono" style="font-size:11.5px">next requests skip #1 during cooldown</text>

              {/* Step 2 box */}
              <rect x="218" y="140" width="218" height="90" rx="11" class="dg-box-ok" />
              <circle cx="236" cy="166" r="4.5" class="dg-pulse" />
              <text x="250" y="171" class="dg-title" style="font-size:14px">2. anthropic</text>
              <text x="234" y="191" class="dg-mono" style="font-size:11.5px">claude-sonnet-5-5</text>
              <text x="234" y="212" class="dg-pill-ok" style="font-size:11px">Healthy · streaming</text>

              {/* Wire to client */}
              <path d="M 436 196 L 526 196" class="dg-wire" />
              <path d="M 436 196 L 526 196" class="dg-flow-ok" marker-end={`url(#${arrowOk})`} />

              {/* Stream output */}
              <rect x="530" y="158" width="96" height="72" rx="11" class="dg-box" />
              <text x="578" y="190" text-anchor="middle" class="dg-title" style="font-size:14px">Reply</text>
              <text x="578" y="210" text-anchor="middle" class="dg-label" style="font-size:11.5px">Zero drop</text>
            </g>
          </svg>
        </div>
        <figcaption class="pelen-diagram-caption">
          {props.caption ??
            "If a provider is unavailable or times out, Pelen puts it in cooldown and falls back automatically."}
        </figcaption>
      </figure>
    );
  }

  return (
    <figure class={cn("pelen-diagram", props.class)}>
      <div class="pelen-diagram-canvas">
        <svg
          viewBox="0 0 850 220"
          role="img"
          aria-label="Fallback ladder flow: request hits step 1 OpenAI which returns 429 and enters a 30 second cooldown; router retries step 2 Anthropic which streams 200 OK; next requests skip step 1 directly to step 2 until cooldown expires."
        >
          <defs>
            <marker id={arrowOk} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 1 1 L 9 5 L 1 9 z" fill="var(--success)" />
            </marker>
            <marker id={arrowWarn} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 1 1 L 9 5 L 1 9 z" fill="var(--warning)" />
            </marker>
            <marker id={arrowPrimary} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 1 1 L 9 5 L 1 9 z" fill="var(--primary)" />
            </marker>
          </defs>

          <g aria-hidden="true">
            {/* Request node */}
            <rect x="12" y="72" width="138" height="68" rx="10" class="dg-box-accent" />
            <text x="24" y="100" class="dg-title">router.stream()</text>
            <text x="24" y="119" class="dg-label">Prompt + messages</text>

            {/* Wire to Step 1 (rate-limited) */}
            <path d="M 150 92 L 222 58" class="dg-wire" />
            <path d="M 150 92 L 222 58" class="dg-flow-warn" marker-end={`url(#${arrowWarn})`} />
            <text x="168" y="52" class="dg-pill-warn">try #1</text>

            {/* Step 1 box */}
            <rect x="226" y="16" width="196" height="80" rx="10" class="dg-box-warn" />
            <circle cx="242" cy="39" r="4" class="dg-pulse-warn" />
            <text x="254" y="43" class="dg-title">1. openai</text>
            <text x="240" y="61" class="dg-mono">gpt-6.2-sol</text>
            <text x="240" y="80" class="dg-pill-warn">HTTP 429 · cooldown 30s</text>

            {/* Failover arc Step 1 -> Step 2 */}
            <path d="M 422 56 C 460 56, 460 134, 496 134" class="dg-wire" />
            <path d="M 422 56 C 460 56, 460 134, 496 134" class="dg-flow-ok" marker-end={`url(#${arrowOk})`} />
            <text x="488" y="74" text-anchor="middle" class="dg-label">auto failover</text>

            {/* Direct skip wire on next request */}
            <path d="M 150 122 C 242 170, 376 170, 496 154" class="dg-wire" />
            <path d="M 150 122 C 242 170, 376 170, 496 154" class="dg-flow" marker-end={`url(#${arrowPrimary})`} />
            <text x="322" y="194" text-anchor="middle" class="dg-mono">next requests skip #1 during cooldown</text>

            {/* Step 2 box */}
            <rect x="500" y="102" width="204" height="80" rx="10" class="dg-box-ok" />
            <circle cx="516" cy="125" r="4" class="dg-pulse" />
            <text x="528" y="129" class="dg-title">2. anthropic</text>
            <text x="514" y="147" class="dg-mono">claude-sonnet-5-5</text>
            <text x="514" y="166" class="dg-pill-ok">200 OK · tokens streamed</text>

            {/* Wire to client */}
            <path d="M 704 142 L 748 142" class="dg-wire" />
            <path d="M 704 142 L 748 142" class="dg-flow-ok" marker-end={`url(#${arrowOk})`} />

            {/* Stream output */}
            <rect x="752" y="110" width="84" height="64" rx="10" class="dg-box" />
            <text x="794" y="138" text-anchor="middle" class="dg-title">Reply</text>
            <text x="794" y="156" text-anchor="middle" class="dg-label">Zero drop</text>
          </g>
        </svg>
      </div>
      <figcaption class="pelen-diagram-caption">
        {props.caption ??
          "Rate limits and transient failures trigger an immediate failover and place the failing step in cooldown so subsequent requests do not waste latency retrying it."}
      </figcaption>
    </figure>
  );
}

/** Request pipeline inside createPelenServer. */
export function ServerPipelineDiagram(props: DiagramProps): JSX.Element {
  const uid = createUniqueId();
  const arrow = `${uid}-arrow`;

  return (
    <figure class={cn("pelen-diagram", props.class)}>
      <div class="pelen-diagram-canvas">
        <svg
          viewBox="0 0 880 156"
          role="img"
          aria-label="Pelen Server request pipeline: Request enters basePath, passes Origin Guard, checks public health or authorize(req), matches Custom Routes in order, then dispatches to mounted Features and returns SSE or uniform JSON errors."
        >
          <defs>
            <marker id={arrow} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 1 1 L 9 5 L 1 9 z" fill="var(--primary)" />
            </marker>
          </defs>

          <g aria-hidden="true">
            {[
              { x: 12, w: 112, title: "Request", sub: "basePath (/api)", accent: false },
              { x: 152, w: 128, title: "Origin Guard", sub: "Host + CSRF", accent: true },
              { x: 308, w: 128, title: "authorize(req)", sub: "Principal ctx", accent: true },
              { x: 464, w: 132, title: "Custom Routes", sub: "Array order", accent: false },
              { x: 624, w: 120, title: "Features", sub: "chat, settings...", accent: false },
              { x: 772, w: 96, title: "Response", sub: "SSE / JSON", accent: false },
            ].map((node, index, arr) => (
              <>
                <rect
                  x={node.x}
                  y="32"
                  width={node.w}
                  height="74"
                  rx="10"
                  class={node.accent ? "dg-box-accent" : "dg-box"}
                />
                <text x={node.x + node.w / 2} y="63" text-anchor="middle" class="dg-title" style="font-size:12px">
                  {node.title}
                </text>
                <text x={node.x + node.w / 2} y="83" text-anchor="middle" class="dg-label">
                  {node.sub}
                </text>
                {index < arr.length - 1 && (
                  <>
                    <path d={`M ${node.x + node.w} 69 L ${arr[index + 1]!.x - 4} 69`} class="dg-wire" />
                    <path d={`M ${node.x + node.w} 69 L ${arr[index + 1]!.x - 4} 69`} class="dg-flow" marker-end={`url(#${arrow})`} />
                  </>
                )}
              </>
            ))}

            <text x="216" y="132" text-anchor="middle" class="dg-label">Runs on all routes</text>
            <text x="372" y="132" text-anchor="middle" class="dg-label">null -&gt; 401</text>
            <text x="720" y="132" text-anchor="middle" class="dg-mono">{"{ error: { code, message, retryable } }"}</text>
          </g>
        </svg>
      </div>
      <figcaption class="pelen-diagram-caption">
        {props.caption ??
          "One Fetch handler enforces Origin Guard and authentication before custom routes and built-in features, returning sanitized errors on failure."}
      </figcaption>
    </figure>
  );
}

/** Eval pipeline highlighting the deterministic-first Hard-Fail Invariant. */
export function EvalPipelineDiagram(props: DiagramProps): JSX.Element {
  const uid = createUniqueId();
  const arrow = `${uid}-arrow`;
  const arrowWarn = `${uid}-warn`;

  return (
    <figure class={cn("pelen-diagram", props.class)}>
      <div class="pelen-diagram-canvas">
        <svg
          viewBox="0 0 860 185"
          role="img"
          aria-label="Evaluation pipeline: Dataset cases run through EvalTarget, then deterministic and media scorers. Any hard fail stops early and skips LLM or VLM judges. Passing outputs enter fenced LLM/VLM judges and aggregate into Wilson confidence intervals and baseline diffs."
        >
          <defs>
            <marker id={arrow} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 1 1 L 9 5 L 1 9 z" fill="var(--primary)" />
            </marker>
            <marker id={arrowWarn} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 1 1 L 9 5 L 1 9 z" fill="var(--warning)" />
            </marker>
          </defs>

          <g aria-hidden="true">
            <rect x="14" y="32" width="132" height="68" rx="10" class="dg-box" />
            <text x="80" y="61" text-anchor="middle" class="dg-title" style="font-size:12px">Dataset Cases</text>
            <text x="80" y="80" text-anchor="middle" class="dg-label">EvalTarget output</text>

            <path d="M 146 66 L 182 66" class="dg-wire" />
            <path d="M 146 66 L 182 66" class="dg-flow" marker-end={`url(#${arrow})`} />

            <rect x="186" y="32" width="188" height="68" rx="10" class="dg-box-accent" />
            <text x="280" y="61" text-anchor="middle" class="dg-title" style="font-size:12px">Deterministic Scorers</text>
            <text x="280" y="80" text-anchor="middle" class="dg-label">Schema, regex, media checks</text>

            {/* Hard fail short-circuit */}
            <path d="M 280 100 L 280 144 L 690 144 L 690 106" class="dg-wire" />
            <path d="M 280 100 L 280 144 L 690 144 L 690 106" class="dg-flow-warn" marker-end={`url(#${arrowWarn})`} />
            <text x="485" y="165" text-anchor="middle" class="dg-pill-warn">
              Hard-Fail Invariant: fail fast &amp; skip paid judge calls
            </text>

            {/* Pass to LLM/VLM judges */}
            <path d="M 374 66 L 418 66" class="dg-wire" />
            <path d="M 374 66 L 418 66" class="dg-flow" marker-end={`url(#${arrow})`} />
            <text x="396" y="54" text-anchor="middle" class="dg-label">pass</text>

            <rect x="422" y="32" width="194" height="68" rx="10" class="dg-box" />
            <text x="519" y="60" text-anchor="middle" class="dg-title" style="font-size:12px">LLM / VLM Judges</text>
            <text x="519" y="79" text-anchor="middle" class="dg-mono">&lt;untrusted_*&gt; fenced</text>

            <path d="M 616 66 L 656 66" class="dg-wire" />
            <path d="M 616 66 L 656 66" class="dg-flow" marker-end={`url(#${arrow})`} />

            <rect x="660" y="32" width="184" height="68" rx="10" class="dg-box-ok" />
            <text x="752" y="61" text-anchor="middle" class="dg-title" style="font-size:12px">Metrics &amp; Diffs</text>
            <text x="752" y="80" text-anchor="middle" class="dg-label">Wilson 95% CI · Baselines</text>
          </g>
        </svg>
      </div>
      <figcaption class="pelen-diagram-caption">
        {props.caption ??
          "Deterministic checks run first so broken outputs never waste LLM judge tokens, and untrusted payloads stay fenced from judge instructions."}
      </figcaption>
    </figure>
  );
}

/** Agent turn & guardrails pipeline diagram. */
export function AgentPipelineDiagram(props: DiagramProps): JSX.Element {
  const uid = createUniqueId();
  const arrow = `${uid}-arrow`;

  return (
    <figure class={cn("pelen-diagram", props.class)}>
      <div class="pelen-diagram-canvas">
        <svg
          viewBox="0 0 840 132"
          role="img"
          aria-label="Agent turn pipeline: User input passes input guardrails, combines with Markdown prompt templates and the AI router, runs schema-validated tools wrapped by before and after tool guardrails, passes streaming-safe output guardrails, and streams to the caller."
        >
          <defs>
            <marker id={arrow} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 1 1 L 9 5 L 1 9 z" fill="var(--primary)" />
            </marker>
          </defs>

          <g aria-hidden="true">
            {[
              { x: 12, w: 138, title: "Input Guardrails", sub: "PII · length · policy", accent: true },
              { x: 178, w: 148, title: "Prompt + Router", sub: "Templates · fallback", accent: false },
              { x: 354, w: 162, title: "Validated Tools", sub: "Before/after guardrails", accent: true },
              { x: 544, w: 146, title: "Output Guardrails", sub: "Streaming-safe checks", accent: true },
              { x: 718, w: 108, title: "Stream", sub: "Budget tracked", accent: false },
            ].map((node, index, arr) => (
              <>
                <rect
                  x={node.x}
                  y="26"
                  width={node.w}
                  height="72"
                  rx="10"
                  class={node.accent ? "dg-box-accent" : "dg-box"}
                />
                <text x={node.x + node.w / 2} y="56" text-anchor="middle" class="dg-title" style="font-size:12px">
                  {node.title}
                </text>
                <text x={node.x + node.w / 2} y="76" text-anchor="middle" class="dg-label">
                  {node.sub}
                </text>
                {index < arr.length - 1 && (
                  <>
                    <path d={`M ${node.x + node.w} 62 L ${arr[index + 1]!.x - 4} 62`} class="dg-wire" />
                    <path d={`M ${node.x + node.w} 62 L ${arr[index + 1]!.x - 4} 62`} class="dg-flow" marker-end={`url(#${arrow})`} />
                  </>
                )}
              </>
            ))}
          </g>
        </svg>
      </div>
      <figcaption class="pelen-diagram-caption">
        {props.caption ??
          "Agents combine typed tools, versioned Markdown prompts, and input/tool/output guardrails on top of the same quota-aware router."}
      </figcaption>
    </figure>
  );
}
