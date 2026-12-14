import type { HTMLAttributes } from "react";

import { cn } from "@/shared/lib/utils";

export type MessageProps = HTMLAttributes<HTMLDivElement> & {
  from: "user" | "assistant";
};

/** 会話の 1 発言。話者はアイコンの丸ではなく、吹き出しの地と字下げで示す（利用者の発言を右へ寄せる）。 */
export function Message({ className, from, children, ...props }: MessageProps) {
  return (
    <div
      className={cn(
        "group w-full min-w-0",
        from === "user" && "pl-12",
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export type MessageContentProps = HTMLAttributes<HTMLDivElement> & {
  variant?: "contained" | "flat";
  from?: "user" | "assistant";
};

export function MessageContent({
  className,
  variant = "contained",
  from = "assistant",
  ...props
}: MessageContentProps) {
  return (
    <div
      className={cn(
        "flex w-full flex-col gap-2 text-sm leading-6 text-foreground",
        variant === "contained" ? "rounded-lg px-4 py-3" : "",
        from === "user" && "bg-muted",
        className
      )}
      {...props}
    />
  );
}
