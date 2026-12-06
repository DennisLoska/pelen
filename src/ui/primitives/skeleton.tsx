import { splitProps, type JSX } from "solid-js";
import { cn } from "../cn.js";

/** Props for {@link Skeleton}. */
export interface SkeletonProps extends JSX.HTMLAttributes<HTMLDivElement> {
  /** Additional classes (typically sizing) merged onto the placeholder. */
  class?: string;
}

/** Decorative pulsing placeholder shown while content loads; hidden from assistive technology. */
export function Skeleton(props: SkeletonProps): JSX.Element {
  const [local, rest] = splitProps(props, ["class"]);
  return (
    <div class={cn("animate-pulse rounded-md bg-muted", local.class)} {...rest} aria-hidden="true" />
  );
}
