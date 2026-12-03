/**
 * End-to-end test of zero-knowledge trade receipts on a live network: a real private perp round trip, a receipt saved from
 * Private activity and checked on /inspect, then the same trade proved for a competition handle and entered from the
 * competition page. Throws on any step that doesn't show what it should.
 *
 *   REC_BASE=http://localhost:3201 LIVE_KEY=0x... OUT=/tmp/e2e MARKET=TSLA SIZE=0.3 MARGIN=80 HANDLE=rooq_e2e \
 *     PW_CHANNEL=chrome node apps/web/scripts/walkthrough/receipt-e2e.mjs
 *
 * The local build needs NEXT_PUBLIC_COMPETITION_API_URL pointing at a competition server (scripts/competition-dev.ts).
 */
import { writeFileSync } from "node:fs";
import { BASE, startRecorder } from "./recorder.mjs";

const OUT = process.env.OUT;
const MARKET = process.env.MARKET ?? "TSLA";
const SIZE = process.env.SIZE ?? "0.3";
const MARGIN = process.env.MARGIN ?? "80";
const HANDLE = process.env.HANDLE ?? "rooq_e2e";
/** Matches the size however the app trims it: 0.3, 0.30, 0.3000. */
const SIZE_RE = `${String(Number(SIZE)).replace(".", "\\.")}0*`;
/** SKIP_OPEN=1 closes a position of this size that is already open; SKIP_TRADE=1 reuses a round trip that already closed. */
const SKIP_TRADE = process.env.SKIP_TRADE === "1";
const SKIP_OPEN = process.env.SKIP_OPEN === "1";

const rec = await startRecorder(null, process.env.LIVE_KEY);
const { page } = rec;
const step = (name) => console.log(`== ${name} ${new Date().toISOString()}`);

async function waitForPosition(timeout = 900000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (await page.getByTestId("position-card").filter({ hasText: new RegExp(`Long ${MARKET}`) }).first().waitFor({ timeout: 20000 }).then(() => true, () => false)) return;
    await page.getByRole("button", { name: /Operations/ }).first().click();
    await page.waitForTimeout(800);
    const dialog = page.getByRole("dialog");
    const top = ((await dialog.getByRole("listitem").first().innerText().catch(() => "")) || "").replace(/\s+/g, " ");
    if (/Failed/.test(top)) console.log(`   operation: ${top.slice(0, 200)}`);
    const retry = dialog.getByRole("button", { name: "Retry" }).first();
    if (/Failed/.test(top) && (await retry.isVisible().catch(() => false))) {
      await retry.click();
      await rec.signIn();
    }
    await page.keyboard.press("Escape");
  }
  throw new Error("no fill before the timeout");
}

try {
  step("open account");
  await rec.openAccount();

  // The account may hold other positions; every step below acts on the card for this size only.
  // Values may be hidden on cards, so the card is found by side and market; run this on an account with one such position.
  const card = () => page.getByTestId("position-card").filter({ hasText: new RegExp(`Long ${MARKET}`) }).first();
  if (!SKIP_TRADE) {
  if (!SKIP_OPEN) {
  step(`open a ${SIZE} ${MARKET} long`);
  await rec.navigate(`/app/trade/${MARKET}?mode=perps`);
  await page.getByRole("textbox", { name: "Size", exact: true }).waitFor({ timeout: 180000 });
  await page.waitForFunction(() => Number((/Private balance\s*([\d,.]+)/.exec(document.body.innerText)?.[1] ?? "0").replace(/,/g, "")) > 0, null, { timeout: 300000, polling: 1000 });
  await page.getByRole("textbox", { name: "Size", exact: true }).pressSequentially(SIZE, { delay: 60 });
  await page.getByRole("textbox", { name: "Margin", exact: true }).pressSequentially(MARGIN, { delay: 60 });
  await page.waitForTimeout(3000);
  await page.getByRole("button", { name: "Place order" }).click();
  await rec.signIn();
  await waitForPosition();
  } else {
    await rec.navigate(`/app/trade/${MARKET}?mode=perps`);
  }

  step("close it");
  const reveal = page.getByRole("button", { name: "Show values" }).first();
  if (await reveal.isVisible({ timeout: 10000 }).catch(() => false)) await reveal.click();
  await card().waitFor({ timeout: 300000 });
  await page.waitForTimeout(8000);
  const before = await rec.confirmedOps();
  await card().getByRole("button", { name: "Manage" }).click();
  await page.getByRole("dialog").getByRole("tab", { name: "Close" }).click();
  await page.waitForTimeout(2000);
  await page.getByRole("dialog").getByRole("button", { name: "Close position" }).click();
  await rec.waitOperation(before, 600000);
  await page.keyboard.press("Escape");
  }

  step("save a trade receipt from Private activity");
  await rec.navigate("/app/activity");
  // A wallet that hid values before keeps them hidden; the titles this test reads need them shown.
  await page.locator("li details").first().waitFor({ timeout: 300000 });
  const show = page.getByRole("button", { name: "Show values" }).first();
  if (await show.isVisible().catch(() => false)) await show.click();
  await page.getByRole("button", { name: "Hide values" }).first().waitFor({ timeout: 30000 }).catch(() => undefined);
  const entry = page.locator("li details", { has: page.locator("summary", { hasText: new RegExp(`Closed long ${SIZE_RE} ${MARKET}`) }) }).first();
  await entry.waitFor({ timeout: 600000 });
  await entry.locator("summary").click();
  const picker = entry.getByRole("group", { name: "Share this result" });
  await picker.getByLabel("Market").check();
  await picker.getByLabel("Long or short").check();
  // The payout note has to be in the tree before the proof can be made; until then the panel says so and we try again.
  let receiptText = null;
  for (let attempt = 0; attempt < 20 && !receiptText; attempt++) {
    const download = page.waitForEvent("download", { timeout: 120000 }).then((d) => d, () => null);
    await picker.getByRole("button", { name: "Save trade receipt" }).click();
    const d = await download;
    if (d) {
      const path = `${OUT}/trade-receipt.json`;
      await d.saveAs(path);
      receiptText = (await import("node:fs")).readFileSync(path, "utf8");
    } else {
      console.log(`   not yet: ${(await picker.getByRole("alert").innerText().catch(() => "no message")).slice(0, 160)}`);
      await page.waitForTimeout(30000);
    }
  }
  if (!receiptText) throw new Error("no trade receipt was saved");
  const receipt = JSON.parse(receiptText);
  console.log(`   receipt: ${receipt.type} v${receipt.version}, ${receipt.publicInputs.length} public inputs, proof ${(receipt.proof.length - 2) / 2} bytes`);

  step("check it on /inspect");
  // Text filled before hydration lands in the DOM but not in React's state, which leaves the button disabled.
  await page.goto(`${BASE}/inspect`, { waitUntil: "networkidle", timeout: 180000 });
  await page.getByPlaceholder('{ "receipts": [ … ] }').fill(receiptText);
  await page.getByRole("button", { name: "Check receipt" }).click();
  const result = page.getByTestId("trade-receipt-result");
  await result.waitFor({ timeout: 180000 });
  const checked = (await result.innerText()).replace(/\s+/g, " ");
  console.log(`   inspect: ${checked.slice(0, 300)}`);
  if (!/Proven trade/.test(checked) || !new RegExp(MARKET).test(checked) || !/Long/.test(checked)) throw new Error("inspect didn't confirm the receipt");

  step("enter it from the competition page");
  await rec.openAccount();
  await rec.navigate("/app/competition");
  await page.getByLabel("Your X handle").fill(HANDLE);
  const row = page.locator("li", { hasText: new RegExp(`Long ${SIZE_RE} ${MARKET}`) }).last();
  await row.getByRole("button", { name: "Prove and enter" }).click();
  await row.getByText(/Entered at|already|isn't|doesn't|refused|window/i).first().waitFor({ timeout: 300000 });
  const outcome = (await row.innerText()).replace(/\s+/g, " ");
  console.log(`   entry: ${outcome}`);
  if (!/Entered at/.test(outcome)) throw new Error("the competition refused the entry");
  const board = page.getByTestId("competition-board");
  await board.getByText(`@${HANDLE}`).waitFor({ timeout: 60000 });
  console.log(`   board: ${(await board.innerText()).replace(/\s+/g, " ").slice(0, 200)}`);
  writeFileSync(`${OUT}/result.json`, JSON.stringify({ ok: true, inspect: checked, entry: outcome }, null, 2));
  step("passed");
} catch (error) {
  await page.screenshot({ path: `${OUT}/failure.png` }).catch(() => undefined);
  console.error(`FAILED: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
} finally {
  await rec.finish().catch(() => undefined);
  process.exit(process.exitCode ?? 0);
}
