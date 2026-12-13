import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { findChromeExecutable } from "../server/browser.mjs";

const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".avif"]);

function collectImages(inputs) {
  const files = [];
  for (const raw of inputs || []) {
    const abs = path.resolve(String(raw));
    if (!fs.existsSync(abs)) continue;
    const st = fs.statSync(abs);
    if (st.isDirectory()) {
      const entries = fs
        .readdirSync(abs)
        .filter((f) => IMAGE_EXTS.has(path.extname(f).toLowerCase()))
        .sort();
      for (const f of entries) {
        files.push(path.join(abs, f));
      }
    } else if (st.isFile() && IMAGE_EXTS.has(path.extname(abs).toLowerCase())) {
      files.push(abs);
    }
  }
  return [...new Set(files)];
}

function escapeHtml(s) {
  return String(s || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/**
 * Generates a high-contrast darkroom Contact Sheet PNG for rapid visual QA.
 */
export async function generateContactSheet({
  inputs,
  outPath,
  columns = 0,
  title = "Google Flow Contact Sheet QA",
}) {
  const files = collectImages(inputs);
  if (files.length === 0) {
    const err = new Error("未找到可拼版的图片文件（支持 PNG / JPG / WEBP）。");
    err.code = "INVALID_ARGUMENT";
    throw err;
  }

  const absOut = path.resolve(outPath);
  fs.mkdirSync(path.dirname(absOut), { recursive: true });

  const cols =
    columns > 0
      ? Math.min(6, Math.max(1, Math.round(columns)))
      : files.length <= 2
        ? files.length
        : files.length <= 6
          ? 3
          : 4;
  const rows = Math.ceil(files.length / cols);
  const cellW = 420;
  const cellH = 290;
  const pad = 28;
  const gap = 18;
  const headerH = 54;
  const width = pad * 2 + cols * cellW + (cols - 1) * gap;
  const height = pad * 2 + headerH + rows * cellH + (rows - 1) * gap;

  const cardsHtml = files
    .map((filePath, idx) => {
      const ext = path.extname(filePath).toLowerCase();
      const mime =
        ext === ".jpg" || ext === ".jpeg"
          ? "image/jpeg"
          : ext === ".webp"
            ? "image/webp"
            : "image/png";
      const dataUrl = `data:${mime};base64,${fs.readFileSync(filePath).toString("base64")}`;
      const label = path.basename(filePath);
      const kb = Math.round(fs.statSync(filePath).size / 1024);
      return `<div class="cell">
        <div class="thumb"><img src="${dataUrl}" /></div>
        <div class="meta">
          <span class="idx">#${String(idx + 1).padStart(2, "0")}</span>
          <span class="name">${escapeHtml(label)}</span>
          <span class="size">${kb} KB</span>
        </div>
      </div>`;
    })
    .join("\n");

  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    width: ${width}px;
    height: ${height}px;
    background: #1e2030;
    color: #cad3f5;
    font-family: "Inter", "Segoe UI", "PingFang SC", "Noto Sans SC", sans-serif;
    padding: ${pad}px;
    font-variant-numeric: lining-nums tabular-nums;
  }
  .header {
    height: ${headerH}px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    border-bottom: 1px solid rgba(165, 173, 203, 0.16);
    margin-bottom: 16px;
    padding-bottom: 12px;
  }
  .title { font-size: 18px; font-weight: 700; color: #cad3f5; letter-spacing: -0.01em; }
  .sub { font-size: 13px; color: #939bb8; }
  .grid {
    display: grid;
    grid-template-columns: repeat(${cols}, ${cellW}px);
    gap: ${gap}px;
  }
  .cell {
    width: ${cellW}px;
    height: ${cellH}px;
    background: #24273a;
    border: 1px solid rgba(165, 173, 203, 0.16);
    border-radius: 10px;
    overflow: hidden;
    display: flex;
    flex-direction: column;
  }
  .thumb {
    flex: 1 1 auto;
    min-height: 0;
    background: #181926;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
  }
  .thumb img {
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
    display: block;
  }
  .meta {
    height: 36px;
    padding: 0 12px;
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 12px;
    border-top: 1px solid rgba(165, 173, 203, 0.12);
    background: #1e2030;
  }
  .idx { color: #c6a0f6; font-weight: 700; flex-shrink: 0; }
  .name { color: #cad3f5; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; }
  .size { color: #939bb8; flex-shrink: 0; }
</style>
</head>
<body>
  <div class="header">
    <div class="title">${escapeHtml(title)}</div>
    <div class="sub">${files.length} items</div>
  </div>
  <div class="grid">${cardsHtml}</div>
</body>
</html>`;

  const executablePath = findChromeExecutable();
  const browser = await chromium.launch({
    ...(executablePath ? { executablePath } : {}),
    headless: true,
    args: ["--no-sandbox", "--disable-gpu"],
  });
  try {
    const page = await browser.newPage({
      viewport: { width, height },
      deviceScaleFactor: 1,
    });
    await page.setContent(html, { waitUntil: "load" });
    await page.waitForTimeout(150);
    await page.screenshot({ path: absOut, fullPage: true });
    return {
      outPath: absOut,
      count: files.length,
      width,
      height,
      files,
    };
  } finally {
    await browser.close();
  }
}
