/**
 * Records the site tour for the tutorial: the landing page, then the markets page once live prices have loaded.
 *
 *   REC_CHAIN=bnb REC_BASE=https://bnb.rooq.space LIVE_KEY=0x... OUT=/path node apps/web/scripts/walkthrough/record-tour.mjs
 */
import { BASE, startRecorder } from "./recorder.mjs";

const rec = await startRecorder(process.env.OUT, process.env.LIVE_KEY);
const { page, mark } = rec;
await page.addInitScript(() => localStorage.setItem("rooq-consent-v1", JSON.stringify({ analytics: false, decidedAt: "2026-12-07T00:00:00.000Z" })));
try {
  // Warm the markets data off camera so the edit can cut straight to a loaded table.
  await page.goto(`${BASE}/app/markets`, { waitUntil: "domcontentloaded", timeout: 180000 });
  await page.waitForFunction(() => /\$\s?[\d,]+\.\d/.test(document.querySelector("table")?.innerText ?? ""), null, { timeout: 600000, polling: 1000 });
  mark("prices-warm");
  await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded", timeout: 180000 });
  await page.waitForTimeout(5000);
  mark("home");
  for (let i = 0; i < 4; i++) { await page.mouse.wheel(0, 500); await page.waitForTimeout(2200); }
  mark("home-scrolled");
  await rec.navigate("/app/markets");
  await page.waitForFunction(() => /\$\s?[\d,]+\.\d/.test(document.querySelector("table")?.innerText ?? ""), null, { timeout: 600000, polling: 500 });
  mark("markets");
  await page.waitForTimeout(6000);
  await page.mouse.move(700, 420);
  await page.waitForTimeout(3000);
  mark("end");
} catch (error) {
  await rec.fail(error);
  process.exitCode = 1;
} finally {
  await rec.finish();
}
