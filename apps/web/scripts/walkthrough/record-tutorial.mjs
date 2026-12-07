/**
 * Records the six-part tutorial in one continuous session on a fresh wallet: the site, connecting, test funds, shielding,
 * a private perp opened and closed, a trade receipt, and the competition page. Nothing is entered in the live competition.
 *
 *   REC_CHAIN=bnb REC_BASE=https://bnb.rooq.space LIVE_KEY=0x... OUT=/path node apps/web/scripts/walkthrough/record-tutorial.mjs
 */
import { BASE, startRecorder } from "./recorder.mjs";

const OUT = process.env.OUT;
const SIZE = process.env.SIZE ?? "0.2";
const MARGIN = process.env.MARGIN ?? "60";
const SHIELD = process.env.SHIELD ?? "200";

const rec = await startRecorder(OUT, process.env.LIVE_KEY);
const { page, mark } = rec;
await page.addInitScript(() => localStorage.setItem("rooq-consent-v1", JSON.stringify({ analytics: false, decidedAt: "2026-12-07T00:00:00.000Z" })));

async function waitForPosition(timeout = 900000) {
  const card = page.getByTestId("position-card").first();
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (await card.waitFor({ timeout: 20000 }).then(() => true, () => false)) return;
  }
  throw new Error("no fill before the timeout");
}

const RESUME = process.env.RESUME === "1";

try {
  if (RESUME) {
    await rec.openAccount();
    await rec.navigate("/app/markets");
    await page.waitForFunction(() => /\$\s?[\d,]+\.\d|\b\d{2,}\.\d{2}\b/.test(document.querySelector("table")?.innerText ?? ""), null, { timeout: 300000, polling: 500 }).catch(() => undefined);
    await page.waitForTimeout(5000);
    mark("markets-loaded");
    await rec.navigate("/app/portfolio");
    await page.getByRole("button", { name: "Show values" }).first().click({ timeout: 10000 }).catch(() => undefined);
    await page.waitForTimeout(8000);
    mark("balance-confirmed");
  }
  if (!RESUME) {
  await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded", timeout: 180000 });
  await page.waitForTimeout(4000);
  mark("home");
  await page.mouse.wheel(0, 700);
  await page.waitForTimeout(3000);
  await page.mouse.wheel(0, 700);
  await page.waitForTimeout(3000);
  mark("home-scrolled");
  await page.goto(`${BASE}/app/markets`, { waitUntil: "domcontentloaded", timeout: 180000 });
  await page.waitForTimeout(6000);
  mark("markets");

  await page.goto(`${BASE}/app/portfolio`, { waitUntil: "domcontentloaded", timeout: 180000 });
  await page.waitForTimeout(3000);
  mark("portfolio-empty");
  await page.getByRole("button", { name: "Shield" }).first().click({ timeout: 180000 });
  mark("connect");
  await rec.signIn({ pause: 1500 });
  mark("signed");
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Get test USDC" }).waitFor({ timeout: 60000 });
  await page.waitForTimeout(2000);
  mark("faucet");
  await dialog.getByRole("button", { name: "Get test USDC" }).click();
  await page.waitForTimeout(25000);
  mark("faucet-done");
  await dialog.getByLabel("Amount").click();
  await page.keyboard.type(SHIELD, { delay: 180 });
  await page.waitForTimeout(1500);
  mark("shield-submit");
  const before = await page.getByRole("button", { name: "Shield", exact: true }).count();
  void before;
  await dialog.getByRole("button", { name: "Shield", exact: true }).click({ timeout: 120000 });
  await dialog.getByText(/Shielded/).first().waitFor({ timeout: 300000 }).catch(() => undefined);
  mark("shielded");
  await page.waitForTimeout(3000);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Show values" }).first().click({ timeout: 10000 }).catch(() => undefined);
  await page.waitForTimeout(8000);
  mark("balance");
  }

  await rec.navigate(`/app/trade/BNB?mode=perps`);
  await page.getByLabel("Size").waitFor({ timeout: 120000 });
  await page.waitForFunction((min) => Number((/Private balance\s*([\d,.]+)/.exec(document.body.innerText)?.[1] ?? "0").replace(/,/g, "")) >= min, Number(MARGIN), { timeout: 900000, polling: 1000 });
  await page.waitForTimeout(3000);
  mark("ticket");
  await page.getByLabel("Size").pressSequentially(SIZE, { delay: 160 });
  await page.waitForTimeout(600);
  await page.getByLabel("Margin").pressSequentially(MARGIN, { delay: 160 });
  await page.waitForTimeout(3500);
  mark("place");
  await page.getByRole("button", { name: "Place order" }).click();
  await rec.signIn();
  mark("proving");
  await waitForPosition();
  mark("filled");
  await page.waitForTimeout(4000);
  await page.getByTestId("position-card").first().scrollIntoViewIfNeeded();
  await page.waitForTimeout(4000);
  mark("position");

  const ops = await rec.confirmedOps();
  await page.getByRole("button", { name: "Manage" }).first().click();
  await page.getByRole("dialog").getByRole("tab", { name: "Close" }).click();
  await page.waitForTimeout(2500);
  mark("close");
  await page.getByRole("dialog").getByRole("button", { name: "Close position" }).click();
  await rec.waitOperation(ops, 900000);
  mark("closed");
  await page.keyboard.press("Escape");
  await rec.navigate("/app/portfolio");
  await page.waitForTimeout(7000);
  mark("portfolio-after");

  await rec.navigate("/app/activity");
  await page.waitForTimeout(4000);
  const share = page.getByText("Share this result").first();
  if (!(await share.isVisible().catch(() => false))) await page.locator("summary").first().click();
  await page.waitForTimeout(2500);
  mark("receipt-form");
  await page.getByRole("button", { name: "Save trade receipt" }).first().click({ timeout: 60000 });
  mark("receipt-proving");
  await page.getByRole("button", { name: "Save trade receipt" }).first().waitFor({ timeout: 300000 });
  await page.waitForTimeout(3000);
  mark("receipt-saved");

  await rec.navigate("/app/competition");
  await page.waitForTimeout(5000);
  mark("competition");
  await page.getByPlaceholder("@handle").click({ timeout: 30000 }).catch(() => undefined);
  await page.keyboard.type("@yourhandle", { delay: 160 });
  await page.waitForTimeout(4000);
  mark("competition-handle");
  await page.mouse.wheel(0, 600);
  await page.waitForTimeout(4000);
  mark("end");
} catch (error) {
  await rec.fail(error);
  process.exitCode = 1;
} finally {
  await rec.finish();
}
