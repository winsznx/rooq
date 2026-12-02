import { copy } from "@rooq/ui";
import { listedIdentity } from "@/lib/private/market-list";
import { AssetEmblem, Skeleton } from "../primitives";
import type { Mode } from "./market-header";
import styles from "./trade.module.css";

/**
 * Placeholders for each area of the trade grid while chain state loads. They take the same boxes as the real
 * panels, so nothing moves when data arrives, and the header names the market from static config right away.
 */
export function MarketHeaderSkeleton({ marketKey, mode }: { marketKey: string; mode: Mode }) {
  const id = listedIdentity(marketKey);
  return (
    <section className={`${styles.header} datum`} aria-label={id ? `${id.symbol} market` : "Market"} aria-busy="true">
      <div className={styles.identity}>
        {id ? <AssetEmblem logoUrl={id.logoUrl} assetClass={id.assetClass} size={24} label={id.symbol} /> : <Skeleton width={24} height={24} round />}
        {id ? <h1 className={styles.symbol}>{id.symbol}</h1> : <Skeleton width={64} height={20} />}
      </div>
      <Skeleton width={128} height={32} round />
      <div className={styles.priceBlock}>
        <Skeleton width={104} height={24} />
        <span className={styles.priceLabel}>{mode === "perps" ? copy.perps.markPrice : "Oracle price"}</span>
      </div>
      <div className={styles.meta}>
        <Skeleton width={72} height={20} round />
        <Skeleton width={180} height={14} />
      </div>
    </section>
  );
}

export function ChartSkeleton() {
  return (
    <div className={styles.chart} aria-busy="true">
      <div className={styles.chartHead}>
        <Skeleton width={140} height={16} />
        <Skeleton width={96} height={28} round />
      </div>
      <div className={styles.chartSkeleton}>
        <Skeleton width="100%" height="100%" />
      </div>
    </div>
  );
}

export function TicketSkeleton() {
  const field = (
    <div className={styles.skeletonField}>
      <Skeleton width={56} height={12} />
      <Skeleton width="100%" height={44} />
    </div>
  );
  return (
    <div className={styles.skeletonTicket} aria-busy="true">
      <span className="sr-only" role="status">Loading market</span>
      <Skeleton width="100%" height={40} round />
      {field}
      {field}
      <div className={styles.skeletonField}>
        <Skeleton width={150} height={12} />
        <Skeleton width="100%" height={36} round />
      </div>
      <div>
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className={styles.skeletonLine}>
            <Skeleton width={i % 2 ? 96 : 140} height={12} />
            <Skeleton width={64} height={12} />
          </div>
        ))}
      </div>
      <Skeleton width="100%" height={48} round />
    </div>
  );
}

export function TraySkeleton() {
  return (
    <div className={styles.tray} aria-busy="true">
      <div className={styles.trayTabs}>
        <Skeleton width={220} height={28} round />
      </div>
      <div className={styles.skeletonRows}>
        <Skeleton width="100%" height={14} />
        <Skeleton width="70%" height={14} />
      </div>
    </div>
  );
}
