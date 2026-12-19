"use client";

import { useEffect, useState } from "react";
import { Dialog } from "@/components/feedback/dialog";
import { styles } from "./kit";

export interface ShareCardData {
  readonly market: string;
  /** The market's logo, drawn beside its name. Only same-origin paths, so the canvas can still be exported. */
  readonly logoUrl: string | null;
  readonly side: "Long" | "Short";
  readonly leverage: string;
  /** Return on margin, e.g. "+4.21%". */
  readonly returnPct: string;
  readonly positive: boolean;
  readonly entry: string;
  /** "Mark" for an open position, "Closed at" for an ended one. */
  readonly priceLabel: string;
  readonly price: string;
  readonly size: string;
  readonly pnl: string;
  readonly network: string;
}

const W = 1200;
const H = 675;

function fontStack(): string {
  return getComputedStyle(document.body).fontFamily || "system-ui, sans-serif";
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/** Draws the card in this browser. Nothing about the position leaves the device unless the person shares the image. */
export async function drawShareCard(data: ShareCardData, show: { size: boolean; pnl: boolean }): Promise<HTMLCanvasElement> {
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  const font = fontStack();
  const glow = ctx.createRadialGradient(W * 0.12, 0, 0, W * 0.12, 0, W * 0.7);
  glow.addColorStop(0, "#4a2412");
  glow.addColorStop(0.45, "#1a120d");
  glow.addColorStop(0.8, "#0d0f12");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  const [logo, marketLogo] = await Promise.all([loadImage("/brand/logos/wordmark-reversed.svg"), data.logoUrl?.startsWith("/") ? loadImage(data.logoUrl) : Promise.resolve(null)]);
  if (logo) ctx.drawImage(logo, 64, 56, 150, (150 * logo.height) / logo.width || 40);
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = "#f0a970";
  ctx.font = `600 22px ${font}`;
  ctx.textAlign = "right";
  ctx.fillText(`${data.network} testnet`, W - 64, 86);
  ctx.textAlign = "left";

  let nameX = 64;
  if (marketLogo) {
    const size = 56;
    ctx.save();
    ctx.beginPath();
    ctx.arc(64 + size / 2, 214, size / 2, 0, Math.PI * 2);
    ctx.clip();
    ctx.drawImage(marketLogo, 64, 214 - size / 2, size, size);
    ctx.restore();
    nameX = 64 + size + 18;
  }
  ctx.fillStyle = "#ffffff";
  ctx.font = `600 46px ${font}`;
  ctx.fillText(`${data.market} ${data.side} ${data.leverage}`, nameX, 230);

  ctx.fillStyle = data.positive ? "#5fd38a" : "#f07a6a";
  ctx.font = `700 150px ${font}`;
  ctx.fillText(data.returnPct, 58, 390);

  const rows: [string, string][] = [["Entry", data.entry], [data.priceLabel, data.price]];
  if (show.size) rows.push(["Size", data.size]);
  if (show.pnl) rows.push(["PnL", data.pnl]);
  rows.forEach(([label, value], i) => {
    const x = 64 + i * 270;
    ctx.fillStyle = "#8a8f98";
    ctx.font = `500 22px ${font}`;
    ctx.fillText(label, x, 480);
    ctx.fillStyle = "#e7e2dc";
    ctx.font = `600 30px ${font}`;
    ctx.fillText(value, x, 522);
  });

  ctx.fillStyle = "#b9bec6";
  ctx.font = `500 24px ${font}`;
  ctx.fillText("Traded privately on Rooq. Nobody saw this position.", 64, 610);
  ctx.fillStyle = "#f0a970";
  ctx.textAlign = "right";
  ctx.font = `600 26px ${font}`;
  ctx.fillText("rooq.trade", W - 64, 610);
  return canvas;
}

function toBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
}

export function ShareCardDialog({ data, open, onClose }: { data: ShareCardData; open: boolean; onClose: () => void }) {
  const [showSize, setShowSize] = useState(false);
  const [showPnl, setShowPnl] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void drawShareCard(data, { size: showSize, pnl: showPnl }).then((canvas) => {
      if (cancelled) return;
      setUrl(canvas.toDataURL("image/png"));
    });
    return () => {
      cancelled = true;
    };
  }, [open, data, showSize, showPnl]);

  const name = `rooq-${data.market.toLowerCase()}-${data.side.toLowerCase()}.png`;
  const download = () => {
    if (!url) return;
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
  };
  const share = async () => {
    const canvas = await drawShareCard(data, { size: showSize, pnl: showPnl });
    const blob = await toBlob(canvas);
    if (!blob) return;
    const file = new File([blob], name, { type: "image/png" });
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], text: "Traded privately on Rooq" }).catch((error: unknown) => {
        if (!(error instanceof DOMException && error.name === "AbortError")) setNote("Your device couldn't share the image. Download it instead.");
      });
    } else {
      download();
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }} title="Share this trade" description="The image is made on your device. Size and dollar PnL stay off unless you turn them on." width={560}>
      <div className={styles.stack}>
        {/* A data: URL made on this device; next/image has nothing to optimize here. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {url ? <img src={url} alt={`${data.market} ${data.side} ${data.leverage}, ${data.returnPct}`} style={{ width: "100%", borderRadius: 12 }} /> : <div style={{ aspectRatio: "16 / 9", borderRadius: 12, background: "var(--rq-surface-raised)" }} />}
        <label className={styles.row}><input type="checkbox" checked={showSize} onChange={(e) => setShowSize(e.target.checked)} /> Show size</label>
        <label className={styles.row}><input type="checkbox" checked={showPnl} onChange={(e) => setShowPnl(e.target.checked)} /> Show PnL in {data.pnl.split(" ").at(-1)}</label>
        {note ? <p className="notice" role="status">{note}</p> : null}
        <div className={styles.row}>
          <button type="button" className="btn btn-primary" onClick={() => void share()} disabled={!url}>Share image</button>
          <button type="button" className="btn" onClick={download} disabled={!url}>Download</button>
        </div>
      </div>
    </Dialog>
  );
}
