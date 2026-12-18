/**
 * Posts private maker backing on every perps market through the live site, with real proofs. The app's longest
 * backing expiry is 24 hours, so this is meant to be rerun daily.
 *
 *   LIVE_KEY=0x... BACKING_USDG=600 FILL_USD=300 node apps/web/scripts/post-backing.mjs
 *   REC_CHAIN=elysium SHIELD=12000 ... backs the Elysium markets, shielding test USDC first when SHIELD is set.
 *   REC_CHAIN=bnb ...                   the same on BNB Chain testnet.
 *   REC_CHAIN=base ...                  the same on Base Sepolia.
 */
import { SITE, startRecorder } from "./walkthrough/recorder.mjs";

const API = SITE.api;
const ONLY = new Set((process.env.ONLY ?? "").split(",").filter(Boolean));
/** Market ids follow each deploy's symbol order in scripts/deploy-private-chain.sh. */
const CRYPTO_MARKETS = {
  elysium: ["BTC", "ETH", "PAXG", "HYPE", "SOL", "ZEC", "BNB", "AAVE", "TAO", "LTC", "VVV"],
  bnb: ["BNB", "BTC", "ETH", "SOL", "HYPE", "PAXG", "ZEC", "AAVE", "TAO", "LTC", "VVV"],
  base: ["BTC", "ETH", "SOL", "COIN", "TSLA", "NVDA", "AAPL", "HOOD", "CRCL", "GOLD", "CL", "SP500"],
};
const crypto = CRYPTO_MARKETS[process.env.REC_CHAIN ?? ""];
const MARKETS = crypto ? crypto.map((symbol, i) => ({ id: i + 1, symbol })) : [
  { id: 1, symbol: "TSLA" },
  { id: 2, symbol: "AMZN" },
  { id: 3, symbol: "PLTR" },
  { id: 4, symbol: "NFLX" },
  { id: 5, symbol: "AMD" },
  { id: 100, symbol: "BTC" },
  { id: 101, symbol: "ETH" },
];
const BACKING_USDG = process.env.BACKING_USDG ?? "600";
const FILL_USD = Number(process.env.FILL_USD ?? 300);

const { markets } = await (await fetch(`${API}/v1/markets`)).json();
const mark = Object.fromEntries(markets.map((m) => [Number(m.market), Number(BigInt(m.mark) / 10n ** 12n) / 1e6]));

const rec = await startRecorder(null, process.env.LIVE_KEY);
const { page } = rec;
try {
  await rec.openAccount();
  if (process.env.SHIELD) {
    await rec.navigate("/app/portfolio");
    await page.getByRole("button", { name: "Shield" }).first().click({ timeout: 60000 });
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Amount").fill(process.env.SHIELD);
    await dialog.getByRole("button", { name: "Shield", exact: true }).click();
    await dialog.getByText(/Shielded\. It enters/).waitFor({ timeout: 240000 });
    console.log(`shielded ${process.env.SHIELD}`);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(20000);
  }
  for (const { id, symbol } of MARKETS.filter((m) => ONLY.size === 0 || ONLY.has(m.symbol))) {
    // Created markets (BTC, ETH) are listed ahead of creation; back only the ones the read API serves with a mark.
    if (!(mark[id] > 0)) {
      console.log(`skipped ${symbol}: market ${id} isn't live yet`);
      continue;
    }
    const largestFill = (FILL_USD / mark[id]).toFixed(4);
    const before = await rec.confirmedOps();
    await rec.navigate("/app/makers");
    const form = page.getByRole("region", { name: "Post backing" });
    await form.getByLabel("Backing").waitFor({ timeout: 60000 });
    await form.getByRole("radio", { name: new RegExp(symbol) }).or(form.getByRole("button", { name: new RegExp(symbol) })).first().click();
    await form.getByLabel("Backing").fill(BACKING_USDG);
    await form.getByLabel("Largest fill").fill(largestFill);
    await form.getByRole("button", { name: "24 hours" }).click();
    await form.getByRole("button", { name: "Post backing" }).click();
    await rec.waitOperation(before);
    await page.keyboard.press("Escape");
    console.log(`backed ${symbol}: ${BACKING_USDG} USDG, largest fill ${largestFill} (about $${FILL_USD})`);
  }
} catch (error) {
  await rec.fail(error);
  process.exitCode = 1;
} finally {
  await rec.finish();
}
