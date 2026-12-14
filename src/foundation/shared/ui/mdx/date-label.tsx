import type { ComponentProps, PropsWithChildren } from "react";

import { cn } from "@/shared/lib/utils";

/**
 * MDX 内で使用する日付ラベルのプロパティ
 */
export type MdxDateLabelProps = PropsWithChildren<{
  /** 日付を示す ISO 形式などの文字列（dateTime 属性に使用します） */
  date: string;
  /** 追加のスタイルクラス */
  className?: string;
}> &
  Omit<ComponentProps<"time">, "dateTime" | "children" | "className">;

/**
 * MDX コンテンツ内で日付を示すためのラベルコンポーネント。
 */
export function MdxDateLabel({
  date,
  children,
  className,
  ...props
}: MdxDateLabelProps) {
  return (
    <time
      dateTime={date}
      className={cn(
        "font-semibold whitespace-nowrap text-foreground tabular-nums",
        className
      )}
      {...props}
    >
      {children ?? date}
    </time>
  );
}
