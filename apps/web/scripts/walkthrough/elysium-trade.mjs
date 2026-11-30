/**
 * Records one real private perp round trip on elysium.rooq.trade for the launch film: open the account, open a long, wait for
 * the fill, close it. Frames go to OUT (see recorder.mjs); marks.json has the moments the edit cuts on.
 *
 *   REC_CHAIN=elysium LIVE_KEY=0x... OUT=/path MARKET=HYPE SIZE=2 MARGIN=80 node apps/web/scripts/walkthrough/elysium-trade.mjs
 */
import { startRecorder } from "./recorder.mjs";

const OUT = process.env.OUT;
const MARKET = process.env.MARKET ?? "HYPE";
const SIZE = process.env.SIZE ?? "2";
const MARGIN = process.env.MARGIN ?? "80";

const rec = await startRecorder(OUT, process.env.LIVE_KEY);
const { page } = rec;

/**
 * Waits for the fill. A dropped connection on the recording machine fails the order before it is sent (READ_UNAVAILABLE);
 * Operations offers Retry for that, which is what a person would press.
 */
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
try {
  await rec.openAccount();
  rec.mark("account");
  await rec.navigate(`/app/trade/${MARKET}?mode=perps`);
  await page.getByLabel("Size").waitFor({ timeout: 120000 });
  await page.waitForFunction(() => Number((/Private balance\s*([\d,.]+)/.exec(document.body.innerText)?.[1] ?? "0").replace(/,/g, "")) > 0, null, { timeout: 300000, polling: 1000 });
  await page.waitForTimeout(3000);
  rec.mark("ticket");
  await page.getByLabel("Size").pressSequentially(SIZE, { delay: 120 });
  await page.getByLabel("Margin").pressSequentially(MARGIN, { delay: 120 });
  await page.waitForTimeout(4000);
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
  await page.waitForTimeout(5000);
} catch (error) {
  await rec.fail(error);
  process.exitCode = 1;
} finally {
  await rec.finish();
}
