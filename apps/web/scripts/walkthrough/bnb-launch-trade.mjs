/**
 * Records one private BNB perp round trip on the BNB Chain site for the launch film: open the account, top it up with test
 * USDC first when TOP_UP_FIRST=1 (off camera time the edit cuts), open a long, wait for the fill, close it. Frames go to OUT (see
 * recorder.mjs); marks.json has the moments the edit cuts on, and txs.json the explorer links Operations shows.
 *
 *   REC_CHAIN=bnb REC_BASE=https://bnb.rooq.space LIVE_KEY=0x... OUT=/path SIZE=0.5 MARGIN=120 node apps/web/scripts/walkthrough/bnb-launch-trade.mjs
 */
import { writeFileSync } from "node:fs";
import { startRecorder } from "./recorder.mjs";

const OUT = process.env.OUT;
const MARKET = process.env.MARKET ?? "BNB";
const SIZE = process.env.SIZE ?? "0.5";
const MARGIN = process.env.MARGIN ?? "120";
const TOP_UP = Number(process.env.TOP_UP ?? "500");

const rec = await startRecorder(OUT, process.env.LIVE_KEY);
const { page } = rec;
// A visitor who already chose keeps the storage banner off the footage.
await page.addInitScript(() => localStorage.setItem("rooq-consent-v1", JSON.stringify({ analytics: false, decidedAt: "2026-12-04T00:00:00.000Z" })));

/** Gets test USDC from the faucet and shields it, through the same Shield dialog a tester uses. */
async function topUp() {
  const before = await rec.confirmedOps().catch(() => 0);
  await page.getByRole("button", { name: "Shield" }).first().click({ timeout: 60000 });
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Get test USDC" }).click({ timeout: 60000 });
  await page.waitForTimeout(20000);
  await dialog.getByLabel("Amount").fill(String(TOP_UP), { timeout: 60000 });
  await dialog.getByRole("button", { name: "Shield", exact: true }).click({ timeout: 120000 });
  await page.waitForTimeout(5000);
  await page.keyboard.press("Escape");
  await rec.waitOperation(before, 600000).catch((error) => console.log(`top up wait: ${String(error).slice(0, 160)}`));
  await page.keyboard.press("Escape");
}

async function waitForPosition(timeout = 900000) {
  const card = page.getByTestId("position-card").first();
  const start = Date.now();
  let retries = 0;
  while (Date.now() - start < timeout) {
    if (await card.waitFor({ timeout: 20000 }).then(() => true, () => false)) return;
    await page.getByRole("button", { name: /Operations/ }).first().click();
    await page.waitForTimeout(800);
    const dialog = page.getByRole("dialog");
    const top = ((await dialog.getByRole("listitem").first().innerText().catch(() => "")) || "").replace(/\s+/g, " ");
    const retry = dialog.getByRole("button", { name: "Retry" }).first();
    if (/Failed/.test(top) && retries < 5 && (await retry.isVisible().catch(() => false))) {
      retries++;
      console.log(`retry ${retries}: ${top.slice(0, 160)}`);
      rec.mark(`retry${retries}`);
      await retry.click();
      await rec.signIn();
    }
    await page.keyboard.press("Escape");
    await page.waitForTimeout(400);
  }
  throw new Error("no fill before the timeout");
}

async function saveTxLinks() {
  await page.getByRole("button", { name: /Operations/ }).first().click();
  await page.waitForTimeout(1500);
  const links = await page.getByRole("dialog").locator('a[href*="/tx/"]').evaluateAll((as) => as.map((a) => ({ href: a.href, text: (a.closest("li")?.innerText ?? "").replace(/\s+/g, " ").slice(0, 160) })));
  if (OUT) writeFileSync(`${OUT}/txs.json`, JSON.stringify(links, null, 2));
  console.log(`tx links ${links.length}`);
  await page.keyboard.press("Escape");
}

try {
  await rec.openAccount();
  rec.mark("account");
  // TOP_UP_FIRST=1 gets and shields test USDC before the trade; the trade page then waits for the balance either way.
  if (process.env.TOP_UP_FIRST === "1") {
    await topUp();
    rec.mark("toppedup");
  }
  await rec.navigate(`/app/trade/${MARKET}?mode=perps`);
  await page.getByLabel("Size").waitFor({ timeout: 120000 });
  await page.waitForFunction((min) => Number((/Private balance\s*([\d,.]+)/.exec(document.body.innerText)?.[1] ?? "0").replace(/,/g, "")) >= min, Number(MARGIN), { timeout: 600000, polling: 1000 });
  await page.waitForTimeout(3000);
  rec.mark("ticket");
  await page.getByLabel("Size").pressSequentially(SIZE, { delay: 140 });
  await page.waitForTimeout(500);
  await page.getByLabel("Margin").pressSequentially(MARGIN, { delay: 140 });
  await page.waitForTimeout(3500);
  rec.mark("place");
  await page.getByRole("button", { name: "Place order" }).click();
  await rec.signIn();
  await waitForPosition();
  rec.mark("filled");
  console.log("position open");
  await page.waitForTimeout(8000);
  await page.getByTestId("position-card").first().scrollIntoViewIfNeeded();
  await page.waitForTimeout(4000);
  rec.mark("position");
  const before = await rec.confirmedOps();
  await page.getByRole("button", { name: "Manage" }).first().click();
  await page.getByRole("dialog").getByRole("tab", { name: "Close" }).click();
  await page.waitForTimeout(2500);
  rec.mark("close");
  await page.getByRole("dialog").getByRole("button", { name: "Close position" }).click();
  await rec.waitOperation(before, 600000);
  rec.mark("closed");
  console.log("position closed");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(3000);
  await saveTxLinks();
} catch (error) {
  await rec.fail(error);
  process.exitCode = 1;
} finally {
  await rec.finish();
}
