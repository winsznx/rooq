"use client";

import Image from "next/image";
import * as Popover from "@radix-ui/react-popover";
import { CHAIN_CONFIG } from "@/lib/env";
import { BASE_LISTED, NETWORK_ID, type NetworkId } from "@/lib/network";
import styles from "./shell.module.css";

interface NetworkInfo {
  readonly id: NetworkId;
  readonly name: string;
  readonly host: string;
  readonly tint: string;
  readonly monogram: string;
  readonly logo: string | null;
}

/**
 * Each network is its own site. The switcher keeps the page you're on, so BTC on BNB Chain opens BTC on Elysium. Base is
 * listed only where BASE_LISTED says the build may name it.
 */
const ALL_NETWORKS: readonly NetworkInfo[] = [
  { id: "robinhood", name: "Robinhood Chain", host: "https://rooq.trade", tint: "#ccff00", monogram: "R", logo: "/logos/robinhood-chain.png" },
  { id: "bnb", name: "BNB Chain", host: "https://bnb.rooq.trade", tint: "#f0b90b", monogram: "B", logo: "/logos/bnb.png" },
  { id: "elysium", name: "Elysium", host: "https://elysium.rooq.trade", tint: "#c6f432", monogram: "E", logo: "/logos/elysium.png" },
  { id: "base", name: "Base", host: "https://base.rooq.trade", tint: "#0000ff", monogram: "B", logo: "/logos/base.png" },
];

export const NETWORKS: readonly NetworkInfo[] = ALL_NETWORKS.filter((n) => n.id !== "base" || BASE_LISTED);

export const CURRENT_NETWORK: NetworkInfo = NETWORKS.find((n) => n.id === NETWORK_ID) ?? NETWORKS[0]!;

export function NetworkMark({ network, size = 28 }: { network: NetworkInfo; size?: number }) {
  if (network.logo) return <Image src={network.logo} alt="" width={size} height={size} className={styles.networkMark} />;
  return (
    <span className={styles.networkMark} style={{ width: size, height: size, background: network.tint, fontSize: size * 0.46 }} aria-hidden>
      {network.monogram}
    </span>
  );
}

function switchHref(target: NetworkInfo): string {
  if (typeof window === "undefined") return `${target.host}/app`;
  const { pathname, search } = window.location;
  return `${target.host}${pathname.startsWith("/app") ? pathname + search : "/app"}`;
}

function NetworkMenu() {
  return (
    <Popover.Portal>
      <Popover.Content className={styles.networkMenu} side="bottom" align="start" sideOffset={6} collisionPadding={12}>
        <p className={styles.networkMenuTitle}>Switch network</p>
        {NETWORKS.map((n) => {
          const current = n.id === CURRENT_NETWORK.id;
          return (
            <a key={n.id} href={current ? undefined : switchHref(n)} className={styles.networkOption} aria-current={current ? "true" : undefined}>
              <NetworkMark network={n} size={24} />
              <span className={styles.networkOptionText}>
                <strong>{n.name}</strong>
                <span>Testnet</span>
              </span>
              {current ? <span className={styles.networkHere}>You&apos;re here</span> : null}
            </a>
          );
        })}
        <p className={styles.networkMenuNote}>Each network has its own private balance and positions.</p>
      </Popover.Content>
    </Popover.Portal>
  );
}

/** The rail's top card: which network this app is on, the same place Closeout shows its workspace. */
export function NetworkCard() {
  return (
    <Popover.Root>
      <Popover.Trigger className={styles.networkCard} aria-label={`Network: ${CURRENT_NETWORK.name} testnet. Switch network`}>
        <NetworkMark network={CURRENT_NETWORK} size={32} />
        <span className={styles.networkCardText}>
          <strong>{CURRENT_NETWORK.name}</strong>
          <span>{`Testnet · chain ${CHAIN_CONFIG.chainId}`}</span>
        </span>
        <svg className={styles.networkChevron} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
          <path d="m7 10 5 5 5-5" />
        </svg>
      </Popover.Trigger>
      <NetworkMenu />
    </Popover.Root>
  );
}

/** The header's version of the same card, for phones and the compact rail. */
export function NetworkChip() {
  return (
    <Popover.Root>
      <Popover.Trigger className={styles.networkChip} aria-label={`Network: ${CURRENT_NETWORK.name} testnet. Switch network`}>
        <NetworkMark network={CURRENT_NETWORK} size={20} />
        <span className={styles.networkChipName}>{CURRENT_NETWORK.name}</span>
        <span className={styles.networkChipTag}>Testnet</span>
      </Popover.Trigger>
      <NetworkMenu />
    </Popover.Root>
  );
}
