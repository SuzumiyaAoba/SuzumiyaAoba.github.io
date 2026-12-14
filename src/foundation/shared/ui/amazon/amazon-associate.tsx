import { cn } from "@/shared/lib/utils";

export type AmazonAssociateProps = {
  className?: string;
};

export function AmazonAssociate({ className }: AmazonAssociateProps) {
  return (
    <div
      className={cn(
        "space-y-1 border-t border-rule pt-3 text-xs leading-5 text-muted-foreground",
        className
      )}
    >
      <p className="font-semibold text-foreground">
        Amazon アソシエイトについて
      </p>
      <p>
        この記事には Amazon
        アソシエイトのリンクが含まれています。Amazonのアソシエイトとして、SuzumiyaAoba
        は適格販売により収入を得ています。
      </p>
    </div>
  );
}
