import { cn } from "@/shared/lib/utils";
import { Card } from "@/shared/ui/card";

import type { AffiliateProduct } from "@/shared/lib/affiliate-products";

export type AmazonProductSectionProps = {
  products: AffiliateProduct[];
  className?: string;
};

export function AmazonProductSection({
  products,
  className,
}: AmazonProductSectionProps) {
  if (products.length === 0) {
    return null;
  }

  return (
    <section className={cn("space-y-4", className)}>
      {products.map((product) => (
        <Card key={product.id} variant="soft">
          <div className="font-noto flex flex-col gap-4 px-4 py-4 sm:flex-row sm:items-center sm:gap-6">
            <a
              href={product.productUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex w-full justify-center sm:w-36 sm:justify-start"
            >
              <img
                src={product.imageUrl}
                alt={product.title}
                className="h-auto w-full max-w-[160px]"
                loading="lazy"
                decoding="async"
              />
            </a>
            <div className="flex flex-1 flex-col gap-3 sm:min-h-[140px] sm:justify-between">
              <p className="text-sm font-semibold text-foreground">
                {product.title}
              </p>
              <div className="flex flex-wrap gap-x-5">
                <a
                  href={product.productUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="line-link"
                >
                  Amazon.co.jp で購入する
                </a>
                {product.yahooShoppingUrl ? (
                  <a
                    href={product.yahooShoppingUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="line-link"
                  >
                    Yahoo!ショッピングで購入する
                  </a>
                ) : null}
              </div>
            </div>
          </div>
        </Card>
      ))}
    </section>
  );
}
