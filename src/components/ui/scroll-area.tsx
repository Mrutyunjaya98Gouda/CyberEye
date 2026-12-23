import type { ComponentProps } from "react";

import { cn } from "@/lib/utils";

/** Can take the focus, so that a keyboard can scroll it. */
export function ScrollArea({
  className,
  ...props
}: ComponentProps<"div"> & { "aria-label": string }) {
  return <div role="region" tabIndex={0} className={cn("overflow-y-auto", className)} {...props} />;
}
