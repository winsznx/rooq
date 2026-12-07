/**
 * Records the trade receipt and the competition page for the tutorial: no transactions, nothing entered in the live round.
 *
 *   REC_CHAIN=bnb REC_BASE=https://bnb.rooq.space LIVE_KEY=0x... OUT=/path node apps/web/scripts/walkthrough/record-receipt.mjs
 */
import { startRecorder } from "./recorder.mjs";

const rec = await startRecorder(process.env.OUT, process.env.LIVE_KEY);
const { page, mark } = rec;
await page.addInitScript(() => localStorage.setItem("rooq-consent-v1", JSON.stringify({ analytics: false, decidedAt: "2026-12-07T00:00:00.000Z" })));
try {
  await rec.openAccount();
  await rec.navigate("/app/activity");
  await page.getByRole("button", { name: "Show values" }).first().click({ timeout: 30000 }).catch(() => undefined);
  await page.getByText(/Closed long .* paid out/).first().waitFor({ timeout: 600000 });
  await page.waitForTimeout(3000);
  mark("activity");
  await page.getByText(/Closed long .* paid out/).first().click();
  await page.getByRole("button", { name: "Save trade receipt" }).first().waitFor({ timeout: 60000 });
  await page.waitForTimeout(3000);
  mark("receipt-form");
  await page.getByRole("button", { name: "Save trade receipt" }).first().click();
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
