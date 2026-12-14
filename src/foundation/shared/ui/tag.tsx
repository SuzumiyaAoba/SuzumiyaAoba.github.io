import { cn } from "@/shared/lib/utils";

/**
 * Tag コンポーネントのプロップス
 */
type TagProps = {
  /** タグ名 */
  tag: string;
  /** 表示ラベル（省略時はタグ名を使用） */
  label?: string;
  /** リンク先のURL */
  href?: string;
  /** クラス名 */
  className?: string;
};

/**
 * 表示用ラベルを正規化する（#の削除など）
 * @param tag タグ名
 * @param label 指定されたラベル
 * @returns 正規化されたラベル
 */
function normalizeLabel(tag: string, label?: string): string {
  const resolved = label ?? tag;
  return resolved.startsWith("#") ? resolved.slice(1) : resolved;
}

/**
 * タグ表示用コンポーネント。枠やアイコンを付けず、「#」を前に置いた文字で示す。
 * 「#」は読み上げに含めない。
 * @param props タグ名、ラベル、リンクなど
 */
export function Tag({ tag, label, href, className }: TagProps) {
  const content = (
    <>
      <span aria-hidden="true">#</span>
      <span className="min-w-0">{normalizeLabel(tag, label)}</span>
    </>
  );

  if (href) {
    return (
      <a href={href} className={cn("hash-tag", className)}>
        {content}
      </a>
    );
  }

  return <span className={cn("hash-tag", className)}>{content}</span>;
}
