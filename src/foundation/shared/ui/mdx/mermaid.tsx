"use client";

import { useTheme } from "next-themes";
import { useEffect, useId, useState } from "react";

/**
 * Mermaid.js の図を描画するためのプロパティ
 */
type MermaidProps = {
  /** Mermaid.js の記法で記述されたコード */
  code: string;
  /** 追加のスタイルクラス */
  className?: string;
};

/**
 * Mermaid.js の図をクライアントサイドでレンダリングするコンポーネント。
 * テーマ（ライト/ダーク）に応じて描画スタイルを自動的に切り替えます。
 */
export function Mermaid({ code, className }: MermaidProps) {
  const { resolvedTheme } = useTheme();
  const [svg, setSvg] = useState<string | null>(null);
  const [hasError, setHasError] = useState(false);
  const reactId = useId();
  const renderId = `mermaid-${reactId.replaceAll(":", "")}`;

  useEffect(() => {
    let isActive = true;

    const render = async () => {
      try {
        // mermaid は大きいため、実際に図を描画するときだけ動的に読み込む。
        const { default: mermaid } = await import("mermaid");
        // サイトの紙・墨・罫の色に合わせる。mermaid は渡した色から別の色を計算して作るため、CSS 変数ではなく値で渡す。
        mermaid.initialize({
          startOnLoad: false,
          theme: "base",
          themeVariables:
            resolvedTheme === "dark"
              ? {
                  darkMode: true,
                  background: "#131211",
                  primaryColor: "#22201e",
                  primaryTextColor: "#e9e5df",
                  primaryBorderColor: "#4a4640",
                  lineColor: "#a39e96",
                  secondaryColor: "#191817",
                  tertiaryColor: "#131211",
                }
              : {
                  background: "#fcfcfb",
                  primaryColor: "#f2f1ee",
                  primaryTextColor: "#161514",
                  primaryBorderColor: "#c9c4bc",
                  lineColor: "#5c5852",
                  secondaryColor: "#f4f3f0",
                  tertiaryColor: "#fcfcfb",
                },
        });
        const { svg: renderedSvg } = await mermaid.render(renderId, code);
        if (isActive) {
          setSvg(renderedSvg);
          setHasError(false);
        }
      } catch {
        if (isActive) {
          setHasError(true);
        }
      }
    };

    void render();

    return () => {
      isActive = false;
    };
  }, [code, renderId, resolvedTheme]);

  if (hasError) {
    return (
      <pre className={className}>
        <code>{code}</code>
      </pre>
    );
  }

  return (
    <div className={className}>
      {/* 計測時と字間を揃え、本文の letter-spacing によるラベルの見切れを防ぐ。 */}
      <div
        className="mx-auto w-full text-center tracking-normal [&>svg]:mx-auto [&>svg]:inline-block [&>svg]:h-auto [&>svg]:max-w-full"
        dangerouslySetInnerHTML={{ __html: svg ?? "" }}
      />
    </div>
  );
}
