/**
 * Records one private sMAG7 (Stax Mag 7 basket) perp round trip on rooq.trade for the Rooq x Stax launch clip: the markets
 * list, shielding USDG, the ticket, the fill, the position card and the close. Frames go to OUT (see recorder.mjs).
 *
 *   REC_CHAIN=robinhood REC_BASE=https://rooq.trade LIVE_KEY=0x... OUT=/path SIZE=20 MARGIN=17 SHIELD=25 node record-smag7.mjs
 */
import { startRecorder } from "./recorder.mjs";

const OUT = process.env.OUT;
const SIZE = process.env.SIZE ?? "20";
const MARGIN = process.env.MARGIN ?? "17";
const SHIELD = process.env.SHIELD ?? "25";

const rec = await startRecorder(OUT, process.env.LIVE_KEY);
const { page, mark } = rec;
await page.addInitScript(() => localStorage.setItem("rooq-consent-v1", JSON.stringify({ analytics: false, decidedAt: "2026-12-08T00:00:00.000Z" })));

/** A full reload drops the unlocked private account; open it again off camera before the next step needs it. */
async function ensureOpen() {
  const open = page.getByRole("button", { name: /^Open account/ }).first();
  if (!(await open.isVisible({ timeout: 4000 }).catch(() => false))) return;
  console.log("account locked after navigation, opening again");
  await open.click();
  await rec.signIn();
  await page.waitForTimeout(2000);
}

async function waitForPosition(timeout = 900000) {
  const card = page.getByTestId("position-card").first();
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (await card.waitFor({ timeout: 20000 }).then(() => true, () => false)) return;
  }
  throw new Error("no fill before the timeout");
}

try {
  await rec.openAccount();
  await rec.navigate("/app/markets");
  await page.getByText("Stax Mag 7 basket").first().waitFor({ timeout: 180000 });
  await page.getByText("Stax Mag 7 basket").first().scrollIntoViewIfNeeded();
  await page.waitForTimeout(6000);
  mark("markets");

  await rec.navigate("/app/portfolio");
  await ensureOpen();
  const before = await rec.confirmedOps().catch(() => 0);
  await page.getByRole("button", { name: "Shield" }).first().click({ timeout: 60000 });
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Amount").fill(SHIELD, { timeout: 60000 });
  await dialog.getByRole("button", { name: "Shield", exact: true }).click({ timeout: 120000 });
  await page.waitForTimeout(4000);
  await page.keyboard.press("Escape");
  await rec.waitOperation(before, 600000).catch((e) => console.log(`shield wait: ${String(e).slice(0, 160)}`));
  mark("shielded");

  await rec.navigate("/app/trade/SMAG7?mode=perps");
  await ensureOpen();
  await page.getByLabel("Size").waitFor({ timeout: 120000 });
  await page.waitForFunction((min) => Number((/Private balance\s*([\d,.]+)/.exec(document.body.innerText)?.[1] ?? "0").replace(/,/g, "")) >= min, Number(MARGIN), { timeout: 600000, polling: 1000 });
  await page.waitForTimeout(3000);
  mark("ticket");
  await page.getByLabel("Size").pressSequentially(SIZE, { delay: 140 });
  await page.waitForTimeout(500);
  await page.getByLabel("Margin").pressSequentially(MARGIN, { delay: 140 });
  await page.waitForTimeout(3500);
  mark("place");
  await page.getByRole("button", { name: "Place order" }).click();
  await rec.signIn();
  await waitForPosition();
  mark("filled");
  await page.waitForTimeout(6000);
  await page.getByTestId("position-card").first().scrollIntoViewIfNeeded();
  await page.waitForTimeout(4000);
  mark("position");

  const beforeClose = await rec.confirmedOps();
  await page.getByRole("button", { name: "Manage" }).first().click();
  await page.getByRole("dialog").getByRole("tab", { name: "Close" }).click();
  await page.waitForTimeout(2500);
  mark("close");
  await page.getByRole("dialog").getByRole("button", { name: "Close position" }).click();
  await rec.waitOperation(beforeClose, 600000);
  mark("closed");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(3000);
} catch (error) {
  await rec.fail(error);
  process.exitCode = 1;
} finally {
  await rec.finish();
}
