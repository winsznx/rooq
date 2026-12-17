import type { Metadata } from "next";
import Link from "next/link";
import { BASE_LIVE } from "@rooq/config";
import { ArticleShell, PublicPage } from "@/components/public/public-chrome";

const ROOQ_ADDRESS = "0x56f316047b358c0d3c04540ff47ff4373df48ec0";
const COMMUNITY_URL = "https://t.me/rooq_trade";

export const metadata: Metadata = {
  title: "$ROOQ tokenomics",
  description: "What $ROOQ is, where Rooq's revenue goes and what holders get.",
  alternates: { canonical: "/tokenomics" },
};

const ROADMAP: readonly { readonly item: string; readonly when: string }[] = [
  { item: "Voting on new markets", when: "Today, in the community" },
  { item: "First-tester perks", when: "Today" },
  { item: "Burn rounds, starting with the 1.17%", when: "Posted as they happen" },
  { item: "Gas-free trading for holders", when: "Coming, on the test network first" },
  { item: "Half of revenue to buy and burn $ROOQ", when: "From Rooq's first revenue" },
  { item: "Lower fees for holders", when: "At the main launch" },
  { item: "Trade $ROOQ privately", when: "At the main launch" },
];

export default function Tokenomics() {
  return (
    <PublicPage>
      <ArticleShell
        index={[
          { id: "what-is-rooq", label: "What is Rooq" },
          { id: "the-token", label: "The token" },
          { id: "where-the-money-goes", label: "Where the money goes" },
          { id: "what-holders-get", label: "What holders get" },
          { id: "live-and-next", label: "Live and next" },
          { id: "community", label: "Community" },
        ]}
        source={BASE_LIVE ? "Rooq runs on the Robinhood Chain, Elysium, BNB Chain and Base test networks today." : "Rooq runs on the Robinhood Chain, Elysium and BNB Chain test networks today."}
      >
        <h1 className="t-page">$ROOQ tokenomics</h1>

        <h2 id="what-is-rooq" className="t-section">What is Rooq?</h2>
        <p>When you trade on a blockchain, everyone can see your trade. Your wallet, how much you bought, the price you got in at, and the price where you&apos;d get wiped out. Anyone can look it up, copy you, or trade against you.</p>
        <p>Rooq fixes that. You trade the same way, but your position doesn&apos;t show up on the public chain.</p>
        <p>Right now Rooq runs on {BASE_LIVE ? "four" : "three"} test networks. On Robinhood Chain you can buy five Stock Tokens (TSLA, AMZN, PLTR, NFLX and AMD) or go long or short on them, and trade BTC and ETH perps. On Elysium, in the Hyperliquid ecosystem, and on BNB Chain you can trade eleven crypto perps each.{BASE_LIVE ? " On Base you can trade twelve perps: BTC, ETH and SOL, six stocks, gold, oil and the S&P 500." : ""} We build and test everything in public before the main launch.</p>

        <h2 id="the-token" className="t-section">What is $ROOQ?</h2>
        <p>$ROOQ is Rooq&apos;s token.</p>
        <dl className="facts">
          <div>
            <dt>Network</dt>
            <dd className="text">Robinhood Chain</dd>
          </div>
          <div>
            <dt>Total supply</dt>
            <dd className="num">997,000,000</dd>
            <dd className="muted t-small">1,000,000,000 at launch, 3,000,000 burned on Dec 1, 2026</dd>
          </div>
        </dl>
        <p className="muted t-small" style={{ marginTop: 16, marginBottom: 4 }}>Contract address</p>
        <p className="num" style={{ marginTop: 0, overflowWrap: "anywhere", wordBreak: "break-all" }}>{ROOQ_ADDRESS}</p>

        <h2 id="where-the-money-goes" className="t-section">Where the money goes</h2>
        <p>Rooq earns a small fee on trades. <strong>Half of everything Rooq earns is used to buy $ROOQ and burn it.</strong></p>
        <p>Burning means the tokens are destroyed for good. The total supply goes down and never comes back up.</p>
        <p>We burn in rounds. Each round gets a number, and we post the transaction every time, so anyone can check it. The first tokens to go are the ones we&apos;ve already bought back: 1.17% of the total supply.</p>

        <h2 id="what-holders-get" className="t-section">What you get for holding $ROOQ</h2>
        <p><strong>Trade without paying gas.</strong> Every action on a blockchain costs a small fee called gas. Rooq covers it for you today, and holders keep that for free as Rooq grows. To show you hold $ROOQ, you sign once with your wallet, the same way you log in to any crypto app. We check you&apos;ve held for a while, not just for a day, and your wallet stays separate from your Rooq trading account, so holding $ROOQ never reveals what you trade.</p>
        <p><strong>Lower fees.</strong> When Rooq goes live on the main network, holders pay less on every trade.</p>
        <p><strong>Trade $ROOQ privately.</strong> At the main launch, $ROOQ becomes a market on Rooq. Buy, sell and hold it without anyone seeing your balance.</p>
        <p><strong>Vote on what we add next.</strong> Holders choose the next market Rooq lists. Voting starts in our <a href={COMMUNITY_URL} target="_blank" rel="noreferrer">Telegram community</a>.</p>
        <p><strong>First in line.</strong> Every market on Rooq is open to everyone. Holders are our first testers: you see new features early and get a direct line to the team.</p>

        <h2 id="live-and-next" className="t-section">What&apos;s live and what&apos;s next</h2>
        <dl className="facts">
          {ROADMAP.map((r) => (
            <div key={r.item}>
              <dt>{r.item}</dt>
              <dd className="text">{r.when}</dd>
            </div>
          ))}
        </dl>
        <h2 id="community" className="t-section">Join the community</h2>
        <p>The Rooq community is open. Get product news first, vote on new markets and talk to the team directly.</p>
        <p style={{ marginTop: 24, display: "flex", gap: 12, flexWrap: "wrap" }}>
          <a href={COMMUNITY_URL} className="btn btn-primary" target="_blank" rel="noreferrer">Join on Telegram</a>
          <Link href="/app/markets" className="btn">Trade privately on Rooq</Link>
        </p>
      </ArticleShell>
    </PublicPage>
  );
}
