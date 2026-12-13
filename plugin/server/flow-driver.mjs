import fs from "node:fs";
import path from "node:path";
import {
  FlowBrowserError,
  extractGenerationMedia,
  extractProjectsFromUpteDb,
  extractUuidFromText,
  extractVideoStatusFromJwpduf,
  parseBatchExecuteResponse,
} from "./browser.mjs";
import {
  estimateUpscaleCredits,
  normalizeResolution,
  resolveStageResolutions,
  validateMediaInputPaths,
} from "./store.mjs";

const IMAGE_SUBMIT_RPCS = new Set(["ogiZ0b", "Z9cAtf"]);
const VIDEO_SUBMIT_RPCS = new Set(["YhhmEf", "eb1hJf", "nprQif", "MZZa6b"]);
const VIDEO_POLL_INTERVAL_MS = 5000;
const VIDEO_POLL_TIMEOUT_MS = 10 * 60 * 1000;

function filterModeMediaUrls(urls, mode) {
  const unique = [...new Set((urls || []).filter(Boolean))];
  if (mode !== "video") return unique;
  // Exclude Flow's /image/ thumbnail URLs when collecting video outputs
  return unique.filter((u) => !/flow-content\.google\/image\//i.test(u));
}

function assertNotAborted(signal) {
  if (signal?.aborted) {
    throw new FlowBrowserError("CANCELLED", "任务已取消");
  }
}

async function waitVisible(locator, timeout = 1500) {
  return locator
    .first()
    .waitFor({ state: "visible", timeout })
    .then(() => true)
    .catch(() => false);
}

async function sleepAbortable(ms, signal) {
  if (ms <= 0) return;
  assertNotAborted(signal);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new FlowBrowserError("CANCELLED", "任务已取消"));
    };
    if (signal) {
      signal.addEventListener("abort", onAbort, { once: true });
    }
  });
}

function classifyPublicError(errors = [], fallbackMessage = "") {
  const joined = `${errors.join(" ")} ${fallbackMessage}`;
  if (/PUBLIC_ERROR_UNUSUAL_ACTIVITY/i.test(joined)) {
    return {
      code: "CAPTCHA_OR_CHALLENGE",
      message:
        "Google Flow 返回异常活动校验 (PUBLIC_ERROR_UNUSUAL_ACTIVITY)，已暂停生成。请在本地浏览器手动完成验证或重新导入 Cookie。",
    };
  }
  if (/PUBLIC_ERROR_INSUFFICIENT|INSUFFICIENT_CREDITS/i.test(joined)) {
    return {
      code: "INSUFFICIENT_CREDITS",
      message: `积分不足，无法继续生成 (${errors.join(", ") || fallbackMessage})。`,
    };
  }
  if (/PUBLIC_ERROR_/i.test(joined)) {
    return {
      code: "POLICY_BLOCKED",
      message: `请求被 Google Flow 策略或服务端拒绝 (${errors.join(", ")})。`,
    };
  }
  return null;
}

function extFromContentType(contentType = "", mode = "image") {
  const ct = String(contentType).toLowerCase();
  if (ct.includes("image/jpeg") || ct.includes("image/jpg")) return ".jpg";
  if (ct.includes("image/webp")) return ".webp";
  if (ct.includes("image/gif")) return ".gif";
  if (ct.includes("image/png")) return ".png";
  if (ct.includes("video/webm")) return ".webm";
  if (ct.includes("video/quicktime")) return ".mov";
  if (ct.includes("video/mp4")) return ".mp4";
  return mode === "video" ? ".mp4" : ".png";
}

async function dismissOverlays(page) {
  const selectors = [
    "flow-g1-promo-dialog button.close-button",
    "flow-g1-promo-dialog button[aria-label='Close']",
    "flow-change-log-modal button:has-text('Get started')",
    "flow-change-log-modal button.close-button",
    "flow-change-log-modal button[aria-label='Close']",
    "[role='region'] button:has-text('Decline')",
    "button:has-text('Reject all')",
  ];
  for (const sel of selectors) {
    try {
      const loc = page.locator(sel).first();
      if (await waitVisible(loc, 450)) {
        await loc.click({ timeout: 1500 }).catch(() => {});
        await page.waitForTimeout(200);
      }
    } catch {
      // ignore missing overlay
    }
  }
}

async function switchToClassicComposer(page) {
  const settingsBtn = page.locator(".settings-trigger-button").first();
  if (await waitVisible(settingsBtn, 1500)) {
    return "classic";
  }

  // Close flow-agent-panel if open
  const closePanelSelectors = [
    "flow-agent-panel button:not(flow-creative-agent-prompt-box button):has(mat-icon:text-is('right_panel_close'))",
    "flow-agent-panel button[aria-label='Close']",
  ];
  for (const sel of closePanelSelectors) {
    try {
      const btn = page.locator(sel).first();
      if (await waitVisible(btn, 1200)) {
        await btn.click({ timeout: 2000 }).catch(() => {});
        await page.waitForTimeout(300);
      }
    } catch {
      // ignore
    }
  }

  // Toggle off flow-agent-mode-switch if active
  const switchSelectors = [
    "flow-agent-mode-switch button.switch[aria-pressed='true']",
    "button.agent-mode-chip[aria-pressed='true']",
  ];
  for (const sel of switchSelectors) {
    try {
      const sw = page.locator(sel).first();
      if (await waitVisible(sw, 1500)) {
        await sw.click({ timeout: 2000 }).catch(() => {});
        await page.waitForTimeout(400);
      }
    } catch {
      // ignore
    }
  }

  if (await waitVisible(settingsBtn, 10000)) {
    return "classic";
  }

  const agentBox = page.locator("flow-creative-agent-prompt-box").first();
  if (await waitVisible(agentBox, 1500)) {
    return "agent_only";
  }

  throw new FlowBrowserError(
    "UI_DRIFT",
    "未能定位 Flow Classic Composer (.settings-trigger-button) 或输入面板，页面结构可能已变更。"
  );
}

/**
 * Clicks a matching radio/menuitem/option inside an overlay pane,
 * stripping <mat-icon> ligatures (e.g. "image Image", "crop_16_9 16:9", "360p info"),
 * leading emojis ("🍌 Nano Banana 2.1"), and trailing badges ("Leaving Dec 7").
 */
async function clickOverlayItem(overlayLocator, targetText) {
  if (!targetText) return false;
  const target = String(targetText).trim();
  if (!target) return false;

  const idx = await overlayLocator
    .evaluate((pane, want) => {
      const stripDecorations = (el) => {
        const clone = el.cloneNode(true);
        for (const icon of clone.querySelectorAll("mat-icon, .mat-icon, svg")) {
          icon.remove();
        }
        return (clone.textContent || "")
          .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, " ")
          .replace(/\s+Leaving\s+.+$/i, "")
          .replace(/\s+/g, " ")
          .trim();
      };

      const wantLower = want.toLowerCase();
      const candidates = Array.from(
        pane.querySelectorAll("[role='radio'], [role='menuitemradio'], [role='menuitem'], [role='option'], button")
      );

      const visible = [];
      for (let i = 0; i < candidates.length; i++) {
        const el = candidates[i];
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        if (el.disabled || el.getAttribute("aria-disabled") === "true") continue;
        const clean = stripDecorations(el);
        visible.push({ i, clean, lower: clean.toLowerCase() });
      }

      // 1. Exact match
      const exact = visible.find((v) => v.lower === wantLower);
      if (exact) return exact.i;

      // 2. Prefix token match (e.g. "16:9" matches "16:9 Widescreen", "Veo 3.1 - Fast" matches "Veo 3.1 - Fast ...")
      const prefix = visible.find(
        (v) =>
          v.lower.startsWith(wantLower) &&
          (v.lower.length === wantLower.length || /[\s·\-:(]/.test(v.lower[wantLower.length]))
      );
      if (prefix) return prefix.i;

      // 3. Word-boundary contains fallback
      const contains = visible.find((v) => v.lower.includes(wantLower));
      if (contains) return contains.i;

      // 4. Model suffix fallback (e.g. "Omni 1.2 Flash" -> "Omni 1.2")
      const strippedWant = wantLower.replace(/\s+flash$/i, "").trim();
      if (strippedWant && strippedWant !== wantLower) {
        const suffixMatch = visible.find(
          (v) => v.lower === strippedWant || v.lower.startsWith(strippedWant)
        );
        if (suffixMatch) return suffixMatch.i;
      }
      return -1;
    }, target)
    .catch(() => -1);

  if (idx < 0) return false;
  const item = overlayLocator
    .locator("[role='radio'], [role='menuitemradio'], [role='menuitem'], [role='option'], button")
    .nth(idx);
  await item.scrollIntoViewIfNeeded().catch(() => {});
  let clicked = false;
  try {
    await item.click({ timeout: 2500 });
    clicked = true;
  } catch {
    try {
      await item.click({ force: true, timeout: 2500 });
      clicked = true;
    } catch {
      try {
        await item.evaluate((el) => el.click());
        clicked = true;
      } catch {
        clicked = false;
      }
    }
  }
  if (clicked) {
    await overlayLocator.page().waitForTimeout(150).catch(() => {});
  }
  return clicked;
}

async function selectDropdownOption(page, settingsOverlay, triggerSelector, targetText) {
  if (!targetText) return false;
  const trigger = settingsOverlay.locator(triggerSelector).first();
  if (!(await waitVisible(trigger, 1200))) {
    return false;
  }

  await trigger.click({ timeout: 2500 });

  const menuPane = page
    .locator(".cdk-overlay-pane:visible")
    .filter({
      has: page.locator("[role='menuitem'], [role='menuitemradio'], [role='option']"),
    })
    .last();

  if (!(await waitVisible(menuPane, 4000))) {
    return false;
  }

  // Allow mat-menu entrance animation to settle before scrolling/clicking items
  await page.waitForTimeout(180);

  const clicked = await clickOverlayItem(menuPane, targetText);
  await menuPane.waitFor({ state: "hidden", timeout: 1200 }).catch(() => {});

  // Close secondary dropdown only if it remained visible
  if (await menuPane.isVisible().catch(() => false)) {
    await page.keyboard.press("Escape").catch(() => {});
    await menuPane.waitFor({ state: "hidden", timeout: 1000 }).catch(() => {});
  }
  await page.waitForTimeout(150);
  return clicked;
}

async function closeSettingsOverlay(page) {
  for (let i = 0; i < 3; i++) {
    const settingsPane = page
      .locator(".cdk-overlay-pane:visible")
      .filter({ has: page.locator("[role='radio'], [role='menuitem'], flow-prompt-box-settings") })
      .first();
    if (!(await waitVisible(settingsPane, 300))) return;
    await page.keyboard.press("Escape").catch(() => {});
    await page.waitForTimeout(200);
  }
}

async function setVideoDuration(page, settingsOverlay, durationSeconds) {
  const raw = Number(durationSeconds);
  if (!Number.isFinite(raw) || raw <= 0) return false;
  const targetDur = Math.max(3, Math.min(15, Math.round(raw)));

  // 1. Button / radio selection (e.g. Omni 1.1: 4s, 6s, 8s, 10s)
  if (await clickOverlayItem(settingsOverlay, `${targetDur}s`)) {
    return true;
  }

  // 2. Native range slider (e.g. Omni 1.2: <mat-slider><input type="range" aria-label="Length" min="0" max="12"> -> 3-15 Sec)
  const rangeInput = settingsOverlay.locator("input[type='range'], mat-slider input").first();
  if ((await rangeInput.count().catch(() => 0)) > 0) {
    await rangeInput.scrollIntoViewIfNeeded().catch(() => {});

    const readDisplayedSec = async () => {
      const txt = await settingsOverlay.innerText().catch(() => "");
      const m = txt.match(/Length\s*(\d+)\s*Sec/i) || txt.match(/\b(\d+)\s*Sec\b/i);
      return m ? Number(m[1]) : NaN;
    };

    const meta = await rangeInput
      .evaluate((el) => ({
        min: el.min !== "" && Number.isFinite(Number(el.min)) ? Number(el.min) : 3,
        max: el.max !== "" && Number.isFinite(Number(el.max)) ? Number(el.max) : 15,
        val: Number(el.value),
      }))
      .catch(() => ({ min: 0, max: 12, val: NaN }));

    // Google Flow Omni 1.2 uses 0-indexed slider (min=0..max=12 representing 3..15 Sec)
    const displayedNow = await readDisplayedSec();
    const inferredOffset =
      Number.isFinite(displayedNow) && Number.isFinite(meta.val)
        ? displayedNow - meta.val
        : meta.min === 0 && meta.max === 12
          ? 3
          : 0;
    const sliderTarget = Math.max(
      meta.min,
      Math.min(meta.max, targetDur - inferredOffset)
    );

    await rangeInput.fill(String(sliderTarget)).catch(() => {});
    await rangeInput
      .evaluate((el, val) => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
        if (setter) setter.call(el, String(val));
        else el.value = String(val);
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      }, sliderTarget)
      .catch(() => {});
    await page.waitForTimeout(180);

    // Self-verify against the actual visible "Length X Sec" label and nudge with arrow keys if Angular ignored programmatic value
    const afterSec = await readDisplayedSec();
    if (afterSec === targetDur) {
      return true;
    }

    await rangeInput.focus().catch(() => {});
    for (let step = 0; step < 25; step++) {
      const curSec = await readDisplayedSec();
      if (Number.isFinite(curSec)) {
        if (curSec === targetDur) {
          await page.waitForTimeout(150);
          return true;
        }
        await page.keyboard.press(curSec < targetDur ? "ArrowRight" : "ArrowLeft").catch(() => {});
      } else {
        const curVal = await rangeInput.evaluate((el) => Number(el.value)).catch(() => NaN);
        if (!Number.isFinite(curVal) || curVal === sliderTarget) {
          await page.waitForTimeout(150);
          return curVal === sliderTarget;
        }
        await page.keyboard.press(curVal < sliderTarget ? "ArrowRight" : "ArrowLeft").catch(() => {});
      }
      await page.waitForTimeout(60);
    }
    return (await readDisplayedSec()) === targetDur;
  }

  // 3. ARIA role="slider" fallback without <input type="range">
  const ariaSlider = settingsOverlay.locator("[role='slider']").first();
  if (await waitVisible(ariaSlider, 400)) {
    await ariaSlider.scrollIntoViewIfNeeded().catch(() => {});
    await ariaSlider.focus().catch(() => {});
    for (let step = 0; step < 30; step++) {
      const info = await ariaSlider
        .evaluate((el) => ({
          min: Number(el.getAttribute("aria-valuemin") ?? 3),
          max: Number(el.getAttribute("aria-valuemax") ?? 15),
          now: Number(el.getAttribute("aria-valuenow")),
        }))
        .catch(() => null);
      if (!info || !Number.isFinite(info.now)) break;
      const clamped = Math.max(
        Number.isFinite(info.min) ? info.min : 3,
        Math.min(Number.isFinite(info.max) ? info.max : 15, targetDur)
      );
      if (info.now === clamped) {
        await page.waitForTimeout(150);
        return true;
      }
      await page.keyboard.press(info.now < clamped ? "ArrowRight" : "ArrowLeft").catch(() => {});
      await page.waitForTimeout(40);
    }
  }

  return false;
}

async function readCreditQuoteFromOverlay(page) {
  const quoteText = await page
    .locator("flow-credit-cost-label, .settings-credit-cost, .cdk-overlay-pane, flow-prompt-box")
    .allInnerTexts()
    .then((arr) => arr.join("\n"))
    .catch(() => "");
  const match =
    quoteText.match(/(?:Generating will use|will use|Uses|Cost:?)\s*(\d+)\s*credits?/i) ||
    quoteText.match(/\b(\d+)\s*credits?\b/i);
  const quote = match ? Number(match[1]) : null;
  const warningVisible = await waitVisible(
    page.locator("button.prompt-warning-button, .credits-warning"),
    350
  );
  return { quote, warningVisible };
}

async function uploadSingleFileViaTrigger(page, triggerLocator, filePath, signal, projectId = "") {
  assertNotAborted(signal);

  const chipLocator = page.locator(
    "flow-prompt-box img, flow-prompt-box .attachment-chip, flow-prompt-box [data-testid*='ingredient' i]"
  );
  const beforeChipCount = await chipLocator.count().catch(() => 0);
  const beforeBoxImgSrcs = new Set(
    await page
      .locator("flow-prompt-box img")
      .evaluateAll((imgs) =>
        imgs
          .map((im) => (im.getAttribute("src") || "").trim())
          .filter((s) => s && !s.startsWith("data:image/svg"))
      )
      .catch(() => [])
  );

  // Snapshot existing asset-item list & anchor item in the picker BEFORE uploading
  // so we strictly detect the newly prepended index-0 item and NEVER click a shifted older item!
  const preUploadAssetSrcs = new Set();
  let preAssetCount = 0;
  let preAnchorIdx = -1;
  let preAnchorSrc = "";
  const uploadedIds = new Set();

  const uploadRpcPromise = page
    .waitForResponse(
      (res) =>
        res.url().includes("batchexecute") &&
        res.request().method() === "POST" &&
        (res.url().includes("maseQ") || (res.request().postData() || "").includes("maseQ")),
      { timeout: 45000 }
    )
    .then(async (res) => {
      const text = await res.text().catch(() => "");
      return { ok: res.ok(), status: res.status(), text };
    })
    .catch(() => null);

  const agreeBtnSelector =
    ".cdk-overlay-pane button:has-text('I agree'), .cdk-overlay-pane button:has-text('Agree'), .cdk-overlay-pane button:has-text('Continue')";

  let fileInput = page.locator("input[type='file']").first();
  if (await waitVisible(triggerLocator, 2000)) {
    await triggerLocator.click({ timeout: 2500 }).catch(() => {});
    await page.waitForTimeout(450);

    // Wait for picker drawer's existing top asset thumbnail to hydrate BEFORE snapshotting,
    // so `preAnchorSrc` is strictly the real pre-upload index-0 URL (never empty while loading!).
    await page
      .waitForFunction(
        () => {
          const btns = document.querySelectorAll(".cdk-overlay-pane button.asset-item");
          if (btns.length === 0) return false;
          const s0 = (btns[0].querySelector("img")?.getAttribute("src") || "").trim();
          return Boolean(s0 && !s0.startsWith("data:image/svg"));
        },
        null,
        { timeout: 4000 }
      )
      .catch(() => {});

    // Record pre-existing asset items currently shown in the picker drawer
    const existingSrcs = await page
      .locator(".cdk-overlay-pane button.asset-item")
      .evaluateAll((btns) =>
        btns.map((b) => (b.querySelector("img")?.getAttribute("src") || "").trim())
      )
      .catch(() => []);
    preAssetCount = existingSrcs.length;
    preAnchorIdx = existingSrcs.findIndex((s) => s && !s.startsWith("data:image/svg"));
    preAnchorSrc = preAnchorIdx >= 0 ? existingSrcs[preAnchorIdx] : "";
    for (const s of existingSrcs) {
      if (s) preUploadAssetSrcs.add(s);
    }

    const preAgreeBtn = page.locator(agreeBtnSelector).first();
    if (await waitVisible(preAgreeBtn, 500)) {
      await preAgreeBtn.click({ timeout: 1500 }).catch(() => {});
      await page.waitForTimeout(300);
    }

    const uploadMenuBtn = page
      .locator(
        ".cdk-overlay-pane button:has-text('Upload media'), .cdk-overlay-pane button:has-text('Upload'), .cdk-overlay-pane [role='menuitem']:has-text('Upload')"
      )
      .first();

    if (await waitVisible(uploadMenuBtn, 2000)) {
      const [chooser] = await Promise.all([
        page.waitForEvent("filechooser", { timeout: 5000 }).catch(() => null),
        uploadMenuBtn.click({ timeout: 2500 }).catch(() => {}),
      ]);
      if (chooser) {
        await chooser.setFiles(filePath);
      } else {
        fileInput = page.locator("input[type='file']").first();
        if ((await fileInput.count().catch(() => 0)) === 0) {
          throw new FlowBrowserError(
            "REFERENCE_ERROR",
            `点击 Upload 后未弹出文件选择器，无法上传: ${filePath}`
          );
        }
        await fileInput.setInputFiles(filePath);
      }
    } else if ((await fileInput.count().catch(() => 0)) > 0) {
      await fileInput.setInputFiles(filePath);
    } else {
      throw new FlowBrowserError(
        "REFERENCE_ERROR",
        `未找到参考图上传控件，无法上传文件: ${filePath}`
      );
    }
  } else if ((await fileInput.count().catch(() => 0)) > 0) {
    await fileInput.setInputFiles(filePath);
  } else {
    throw new FlowBrowserError(
      "REFERENCE_ERROR",
      `未找到参考图添加按钮，无法上传文件: ${filePath}`
    );
  }

  // Flow shows "Rights to use this image -> I agree" AFTER selecting a file for the first time
  const postAgreeBtn = page.locator(agreeBtnSelector).first();
  if (await waitVisible(postAgreeBtn, 1500)) {
    await postAgreeBtn.click({ timeout: 2000 }).catch(() => {});
    await page.waitForTimeout(400);
  }

  const uploadRes = await uploadRpcPromise;
  if (uploadRes && !uploadRes.ok) {
    throw new FlowBrowserError(
      "REFERENCE_ERROR",
      `参考图上传 RPC (maseQ) 返回 HTTP ${uploadRes.status}`
    );
  }
  if (uploadRes?.text) {
    const parsedUpload = parseBatchExecuteResponse(uploadRes.text);
    for (const frame of parsedUpload.frames || []) {
      if (frame.data) {
        const ex = extractGenerationMedia(frame.data);
        for (const id of ex.mediaIds) {
          if (id && id !== projectId) uploadedIds.add(id);
        }
      }
    }
    if (uploadedIds.size === 0) {
      const matches =
        uploadRes.text.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi) || [];
      for (const id of matches) {
        if (id && id !== projectId) uploadedIds.add(id);
      }
    }
  }

  await page.waitForTimeout(350);
  if ((await chipLocator.count().catch(() => 0)) <= beforeChipCount) {
    // Google Flow inserts the newly uploaded asset at index 0 of `.cdk-overlay-pane button.asset-item`
    // UNSELECTED (leaving the PREVIOUS upload at index 1 with `.asset-item-active` and shown in the
    // preview pane!). Clicking "Add to prompt" BEFORE selecting the new index-0 item attaches the
    // stale previous upload (off-by-one shift)!
    // Correct order:
    //   1. Wait for the newly uploaded item to appear at index 0 (verified by preAnchorSrc shifting
    //      down to index >= preAnchorIdx + 1, filename match in innerText, or picker growing from empty).
    //   2. Click that newly uploaded asset-item FIRST so it becomes `.asset-item-active` in the preview.
    //   3. ONLY THEN click "Add to prompt" (if the picker did not auto-attach on item click).
    const preSrcList = [...preUploadAssetSrcs, ...beforeBoxImgSrcs];
    const idList = [...uploadedIds];
    const uploadedBaseName = path.basename(filePath).toLowerCase();
    const startWait = Date.now();
    const deadline = startWait + 16000;
    let selectedNewItem = false;

    while (Date.now() < deadline && !selectedNewItem) {
      if ((await chipLocator.count().catch(() => 0)) > beforeChipCount) {
        selectedNewItem = true;
        break;
      }
      const probe = await page
        .evaluate(
          ({ ids, preSrcs, anchorIdx, anchorSrc, prevCount, baseName }) => {
            const preSet = new Set(preSrcs);
            const btns = Array.from(document.querySelectorAll(".cdk-overlay-pane button.asset-item"));
            if (btns.length === 0) return { idx: -1, shifted: false };

            if (ids.length > 0) {
              const byId = btns.findIndex((b) => {
                const src = (b.querySelector("img")?.getAttribute("src") || "").trim();
                return src && ids.some((id) => src.includes(id));
              });
              if (byId >= 0) return { idx: byId, shifted: true };
            }

            let shifted = false;
            if (prevCount === 0 && btns.length > 0) {
              shifted = true;
            } else if (anchorSrc) {
              const curAnchorIdx = btns.findIndex(
                (b) => (b.querySelector("img")?.getAttribute("src") || "").trim() === anchorSrc
              );
              if (curAnchorIdx >= anchorIdx + 1) shifted = true;
            } else if (btns.length > prevCount) {
              shifted = true;
            }

            const topSrc = (btns[0].querySelector("img")?.getAttribute("src") || "").trim();
            const topText = (btns[0].innerText || "").toLowerCase();
            const topIsBrandNewSrc = Boolean(
              topSrc && !topSrc.startsWith("data:image/svg") && !preSet.has(topSrc)
            );
            const topMatchesName = Boolean(baseName && topText.includes(baseName));

            // Once the old anchor visibly shifted down by >= 1 slot (or drawer grew from empty),
            // index 0 is strictly the freshly uploaded asset (even when Flow shows the "image"
            // icon placeholder with src="" before modal close).
            if (shifted && (topMatchesName || topIsBrandNewSrc || !topSrc)) {
              return { idx: 0, shifted: true };
            }
            return { idx: -1, shifted };
          },
          {
            ids: idList,
            preSrcs: preSrcList,
            anchorIdx: preAnchorIdx,
            anchorSrc: preAnchorSrc,
            prevCount: preAssetCount,
            baseName: uploadedBaseName,
          }
        )
        .catch(() => ({ idx: -1, shifted: false }));

      if (probe.idx >= 0) {
        const targetBtn = page.locator(".cdk-overlay-pane button.asset-item").nth(probe.idx);
        await targetBtn.click({ timeout: 3000 }).catch(() => {});
        // Wait briefly for the clicked row to become active & preview pane to update
        await page
          .waitForFunction(
            (idx) => {
              const btns = document.querySelectorAll(".cdk-overlay-pane button.asset-item");
              if (!btns[idx]) return true; // modal already closed / auto-attached
              return btns[idx].classList.contains("asset-item-active");
            },
            probe.idx,
            { timeout: 2500 }
          )
          .catch(() => {});
        await page.waitForTimeout(350);
        selectedNewItem = true;
        break;
      }
      await page.waitForTimeout(250);
    }

    if (!selectedNewItem && (await chipLocator.count().catch(() => 0)) <= beforeChipCount) {
      throw new FlowBrowserError(
        "REFERENCE_ERROR",
        `参考图上传后未能在素材选择器中定位到新上传项 (${path.basename(filePath)})，已中止以防误选旧图。`
      );
    }

    // Now that the newly uploaded item is selected in the preview pane, click "Add to prompt"
    if ((await chipLocator.count().catch(() => 0)) <= beforeChipCount) {
      const addToPromptBtn = page
        .locator(
          ".cdk-overlay-pane button:has-text('Add to prompt'), button:has-text('Add to prompt'), button[aria-label*='Add to prompt' i]"
        )
        .first();
      if (await waitVisible(addToPromptBtn, 2500)) {
        await addToPromptBtn.click({ timeout: 3000 }).catch(() => {});
        await page.waitForTimeout(450);
      }
    }
  }
  await page
    .waitForFunction(
      (prevCount) => {
        const els = document.querySelectorAll(
          "flow-prompt-box img, flow-prompt-box .attachment-chip, flow-prompt-box [data-testid*='ingredient' i]"
        );
        return els.length > prevCount;
      },
      beforeChipCount,
      { timeout: 6000 }
    )
    .catch(() => {});

  // Wait briefly for the picker backdrop to dismiss cleanly before the next slot click
  await page
    .locator(".cdk-overlay-backdrop.cdk-overlay-backdrop-showing")
    .first()
    .waitFor({ state: "hidden", timeout: 2500 })
    .catch(() => {});

  const afterBoxImgSrcs = await page
    .locator("flow-prompt-box img")
    .evaluateAll((imgs) =>
      imgs
        .map((im) => (im.getAttribute("src") || "").trim())
        .filter((s) => s && !s.startsWith("data:image/svg"))
    )
    .catch(() => []);
  const attachedSrc = afterBoxImgSrcs.find((s) => !beforeBoxImgSrcs.has(s)) || "";
  return { uploadedIds, attachedSrc };
}

export async function uploadReferenceFiles(
  page,
  { mode, videoMode, referenceImagePaths, endFramePath, signal, projectId = "" }
) {
  const uploadedMediaIds = new Set();
  const isFramesMode =
    mode === "video" &&
    (Boolean(endFramePath) ||
      (videoMode ? videoMode === "frames" : referenceImagePaths.length === 1));

  let startAttachedSrc = "";
  let endAttachedSrc = "";

  if (isFramesMode) {
    if (referenceImagePaths[0]) {
      const startChip = page.locator("flow-prompt-box .empty-chip:has-text('Start')").first();
      const fallbackAdd = page
        .locator("button[aria-label='Add ingredients to the prompt box'], flow-prompt-box button.add-menu-trigger")
        .first();
      const trigger = (await waitVisible(startChip, 1000)) ? startChip : fallbackAdd;
      const res = await uploadSingleFileViaTrigger(
        page,
        trigger,
        referenceImagePaths[0],
        signal,
        projectId
      );
      for (const id of res.uploadedIds) uploadedMediaIds.add(id);
      startAttachedSrc = res.attachedSrc;
    }
    if (endFramePath) {
      const endChip = page.locator("flow-prompt-box .empty-chip:has-text('End')").first();
      if (!(await waitVisible(endChip, 2000))) {
        throw new FlowBrowserError(
          "REFERENCE_ERROR",
          "未找到 Video Frames 模式下的 End 尾帧插槽 (.empty-chip:has-text('End'))。"
        );
      }
      const res = await uploadSingleFileViaTrigger(page, endChip, endFramePath, signal, projectId);
      for (const id of res.uploadedIds) uploadedMediaIds.add(id);
      endAttachedSrc = res.attachedSrc;
    }
  } else {
    const addBtn = page
      .locator(
        "button[aria-label='Add ingredients to the prompt box'], flow-prompt-box button.add-menu-trigger, flow-prompt-box button:has(mat-icon:text-is('add'))"
      )
      .first();
    for (const filePath of referenceImagePaths) {
      const res = await uploadSingleFileViaTrigger(page, addBtn, filePath, signal, projectId);
      for (const id of res.uploadedIds) uploadedMediaIds.add(id);
    }
  }

  const chipCount = await page
    .locator(
      "flow-prompt-box img, flow-prompt-box .attachment-chip, flow-prompt-box [data-testid*='ingredient' i]"
    )
    .count()
    .catch(() => 0);
  if (chipCount === 0) {
    throw new FlowBrowserError(
      "REFERENCE_ERROR",
      "参考图上传后未能确认绑定到提示词输入框 (未检测到附件 Chip)。"
    );
  }

  // Dual-keyframe pre-submit guard: verify Start & End both attached in exact order as 2 distinct images
  if (isFramesMode && referenceImagePaths[0] && endFramePath) {
    const frameImgs = await page
      .locator("flow-prompt-box img")
      .evaluateAll((imgs) =>
        imgs
          .map((im) => (im.getAttribute("src") || "").trim())
          .filter((s) => s && !s.startsWith("data:image/svg"))
      )
      .catch(() => []);
    const distinctImgs = [...new Set(frameImgs)];
    const startStillEmpty = await waitVisible(
      page.locator("flow-prompt-box .empty-chip:has-text('Start')").first(),
      200
    );
    const endStillEmpty = await waitVisible(
      page.locator("flow-prompt-box .empty-chip:has-text('End')").first(),
      200
    );
    if (startStillEmpty || endStillEmpty) {
      throw new FlowBrowserError(
        "REFERENCE_ERROR",
        `首尾双帧校验未通过：${startStillEmpty ? "Start" : "End"} 槽位仍为空，已中止提交以防白扣积分。`
      );
    }
    const sameLocalFile = path.resolve(referenceImagePaths[0]) === path.resolve(endFramePath);
    if (distinctImgs.length < 2 && !sameLocalFile) {
      throw new FlowBrowserError(
        "REFERENCE_ERROR",
        `首尾双帧校验未通过：检测到输入框仅绑定 ${distinctImgs.length} 张不同预览图（疑似重图或串槽），已中止提交以防白扣积分。`
      );
    }
    if (
      !sameLocalFile &&
      startAttachedSrc &&
      endAttachedSrc &&
      frameImgs.length >= 2 &&
      (frameImgs[0] === endAttachedSrc || frameImgs[frameImgs.length - 1] === startAttachedSrc)
    ) {
      throw new FlowBrowserError(
        "REFERENCE_ERROR",
        "首尾双帧顺序校验未通过：检测到 Start/End 槽位图像顺序异常（疑似反转串槽），已中止提交以防白扣积分。"
      );
    }
  }
  return uploadedMediaIds;
}

async function resolveVideoTileThumbs(page) {
  return page
    .evaluate(() => {
      return Array.from(document.querySelectorAll("flow-video-tile img.thumbnail, flow-video-tile img"))
        .map((img) => img.currentSrc || img.src || img.getAttribute("src") || "")
        .filter(Boolean);
    })
    .catch(() => []);
}

async function resolveVideoUrlsWithHover(page, previousUrlsSet, previousThumbsSet) {
  const direct = await resolveMediaUrlsFromDom(page, "video", previousUrlsSet);
  if (direct.length > 0) return direct;

  // flow-video-tile lazily mounts <video src> on hover
  const tiles = page.locator("flow-video-tile");
  const count = await tiles.count().catch(() => 0);
  const collected = [];
  for (let i = 0; i < Math.min(count, 8); i++) {
    const tile = tiles.nth(i);
    const thumbSrc = await tile
      .locator("img")
      .first()
      .evaluate((img) => img.currentSrc || img.src || img.getAttribute("src") || "")
      .catch(() => "");
    if (thumbSrc && previousThumbsSet.has(thumbSrc)) {
      continue;
    }
    await tile.scrollIntoViewIfNeeded().catch(() => {});
    if (await tile.isVisible().catch(() => false)) {
      await tile.hover({ timeout: 2000 }).catch(() => {});
      await page.waitForTimeout(800);
      const vidSrc = await tile
        .evaluate((root) => {
          for (const el of root.querySelectorAll("video, source")) {
            const raw = el.currentSrc || el.src || el.getAttribute("src") || "";
            if (!raw || raw.startsWith("blob:")) continue;
            try {
              return new URL(raw, location.href).href;
            } catch {
              return raw;
            }
          }
          return "";
        })
        .catch(() => "");
      if (vidSrc && !previousUrlsSet.has(vidSrc)) {
        collected.push(vidSrc);
      }
    }
  }
  return [...new Set(collected)];
}

async function resolveMediaUrlsFromDom(page, mode, previousUrlsSet) {
  const found = await page
    .evaluate((m) => {
      const urls = [];
      if (m === "video") {
        const els = document.querySelectorAll(
          "flow-video-tile video, flow-video-tile source, video[src*='/asb/'], video[src*='flow-content']"
        );
        for (const el of els) {
          const raw = el.currentSrc || el.src || el.getAttribute("src") || "";
          if (!raw) continue;
          try {
            urls.push(new URL(raw, location.href).href);
          } catch {
            // ignore
          }
        }
      } else {
        const els = document.querySelectorAll(
          "flow-image-tile img, img[src*='/asb/'], img[src*='flow-content'], img[src*='googleusercontent.com']"
        );
        for (const el of els) {
          const raw = el.currentSrc || el.src || el.getAttribute("src") || "";
          if (!raw) continue;
          if (
            raw.includes("zero_states") ||
            raw.includes("googleusercontent.com/ogw") ||
            raw.includes("googleusercontent.com/a/") ||
            raw.includes("gstatic.com")
          ) {
            continue;
          }
          if ((el.naturalWidth || 0) < 128 || (el.naturalHeight || 0) < 128) {
            continue;
          }
          try {
            urls.push(new URL(raw, location.href).href);
          } catch {
            // ignore
          }
        }
      }
      return [...new Set(urls)];
    }, mode)
    .catch(() => []);

  return found.filter((u) => !previousUrlsSet.has(u));
}

export async function executeFlowGeneration({ browserMgr, store, job, signal }) {
  assertNotAborted(signal);

  const validated = validateMediaInputPaths({
    mode: job.mode,
    aspectRatio: job.aspectRatio,
    referenceImagePath: job.referenceImagePath,
    referenceImagePaths: job.referenceImagePaths,
    endFramePath: job.endFramePath,
  });

  const updateProgress = (stage, percent, message) => {
    if (store.getJob(job.id)) {
      store.setJobProgress(job.id, { stage, percent, message });
    }
  };

  updateProgress("preparing", 5, "正在启动浏览器并检查登录态…");

  return browserMgr.runExclusive(async () => {
    assertNotAborted(signal);
    const { context, page } = await browserMgr.ensureStarted();
    const state = store.getState();
    const flowOrigin = new URL(state.settings.flowUrl || "https://flow.google.com").origin;

    // Step 1: Open Flow & check authentication
    await browserMgr._gotoTarget(page, `${flowOrigin}/?hl=en`, 30000);
    await page.waitForTimeout(1200);
    assertNotAborted(signal);

    const authCheck = await browserMgr.detectChallengeOrAuthWall(page);
    if (authCheck.blocked) {
      store.setAuthStatus({ status: authCheck.authStatus, notes: authCheck.message });
      store.updateAccount({ lastError: authCheck.message });
      throw new FlowBrowserError(authCheck.code, authCheck.message);
    }

    const wiz = await browserMgr.readWizGlobalData(page);
    let projectId = job.projectId || state.account.activeProjectId || "";
    if (!projectId && wiz.hasToken) {
      const projRes = await browserMgr.callBatchExecute(page, "UpteDb", []).catch(() => null);
      const projects = projRes?.rpcResult?.data
        ? extractProjectsFromUpteDb(projRes.rpcResult.data)
        : [];
      if (projects.length > 0) {
        projectId = projects[0].id;
      } else {
        const created = await browserMgr
          .callBatchExecute(page, "jHPbke", ["Untitled Project"])
          .catch(() => null);
        const createdProjects = created?.rpcResult?.data
          ? extractProjectsFromUpteDb(created.rpcResult.data)
          : [];
        if (createdProjects.length > 0) {
          projectId = createdProjects[0].id;
        }
      }
    }

    if (!projectId) {
      throw new FlowBrowserError(
        "UI_DRIFT",
        "无法获取或创建 Google Flow 项目 ID，请先在网页端打开一次 Flow 工作台或检查登录状态。"
      );
    }

    store.updateAccount({ activeProjectId: projectId });
    if (store.getJob(job.id)) {
      store.updateJob({ jobId: job.id, projectId });
    }

    // Step 2: Navigate to /project/<projectId>?hl=en & pre-flight reCAPTCHA Enterprise
    updateProgress("preparing", 12, "正在进入项目工作台并检查 reCAPTCHA 环境…");
    let recaptchaNetworkError = "";
    const onReqFailed = (req) => {
      if (req.url().includes("recaptcha/enterprise.js")) {
        recaptchaNetworkError = req.failure()?.errorText || "request_failed";
      }
    };
    const onResp = (res) => {
      if (res.url().includes("recaptcha/enterprise.js") && res.status() >= 400) {
        recaptchaNetworkError = `HTTP ${res.status()}`;
      }
    };
    page.on("requestfailed", onReqFailed);
    page.on("response", onResp);

    try {
      await browserMgr._gotoTarget(page, `${flowOrigin}/project/${projectId}?hl=en`, 30000);

      const projectAuthCheck = await browserMgr.detectChallengeOrAuthWall(page);
      if (projectAuthCheck.blocked) {
        store.setAuthStatus({
          status: projectAuthCheck.authStatus,
          notes: projectAuthCheck.message,
        });
        store.updateAccount({ lastError: projectAuthCheck.message });
        throw new FlowBrowserError(projectAuthCheck.code, projectAuthCheck.message);
      }

      try {
        await page.waitForFunction(
          () => Boolean(window.grecaptcha && window.grecaptcha.enterprise),
          { timeout: 12000 }
        );
        store.updateAccount({ recaptchaReady: true, lastError: "" });
      } catch {
        const detail = recaptchaNetworkError ? ` (${recaptchaNetworkError})` : "";
        const msg =
          `无法加载 Google reCAPTCHA Enterprise${detail}，直接点击生成会卡在“•••”。请在设置中配置 Proxy Server（例如 http://127.0.0.1:7890）或设置环境变量 GOOGLE_FLOW_PROXY / HTTPS_PROXY。`;
        store.updateAccount({ recaptchaReady: false, lastError: msg });
        throw new FlowBrowserError("RECAPTCHA_UNAVAILABLE", msg);
      }
    } finally {
      page.off("requestfailed", onReqFailed);
      page.off("response", onResp);
    }

    assertNotAborted(signal);

    // Wait for Angular workspace UI to render after grecaptcha initializes
    await waitVisible(
      page.locator(
        ".settings-trigger-button, flow-creative-agent-prompt-box, flow-agent-panel, flow-g1-promo-dialog, flow-change-log-modal"
      ),
      10000
    );
    await dismissOverlays(page);

    // Step 3: Switch to Classic Composer
    updateProgress("configuring", 20, "正在切换至 Classic Composer 并配置参数…");
    const composerMode = await switchToClassicComposer(page);

    let estimatedCreditsCost = 0;
    const { nativeResolution, upscaleTarget } = resolveStageResolutions(
      job.mode,
      job.model,
      job.resolution
    );
    const upscalePerClipCredits = upscaleTarget
      ? estimateUpscaleCredits(job.mode, upscaleTarget)
      : 0;

    if (composerMode === "classic") {
      const settingsBtn = page.locator(".settings-trigger-button").first();
      await settingsBtn.click({ timeout: 3000 });
      const settingsOverlay = page
        .locator(".cdk-overlay-pane:visible")
        .filter({ has: page.locator("flow-prompt-box-settings, [role='radio']") })
        .last();
      await settingsOverlay.waitFor({ state: "visible", timeout: 5000 });

      if (job.mode === "video") {
        await clickOverlayItem(settingsOverlay, "Video");
        await page.waitForTimeout(250);
        const useIngredients =
          !validated.endFramePath &&
          (job.videoMode === "ingredients" ||
            (!job.videoMode && validated.referenceImagePaths.length > 1));
        await clickOverlayItem(settingsOverlay, useIngredients ? "Ingredients" : "Frames");
        await page.waitForTimeout(200);

        if (job.model) {
          await selectDropdownOption(
            page,
            settingsOverlay,
            "button[aria-label='Select model family'], button[aria-label*='model' i]",
            job.model
          );
        }
        if (job.aspectRatio) {
          const arClicked = await clickOverlayItem(settingsOverlay, job.aspectRatio);
          if (!arClicked) {
            await selectDropdownOption(
              page,
              settingsOverlay,
              "button[aria-label^='Aspect ratio']",
              job.aspectRatio
            );
          }
        }
        const modelSupportsNativeRes = /omni\s*1\./i.test(job.model || "");
        const modelSupportsDuration = /omni\s*1\.|veo\s*3\.1/i.test(job.model || "");
        if (modelSupportsNativeRes && nativeResolution) {
          const resClicked = await clickOverlayItem(settingsOverlay, nativeResolution);
          if (!resClicked) {
            await selectDropdownOption(
              page,
              settingsOverlay,
              "button[aria-label*='resolution' i]",
              nativeResolution
            );
          }
        }
        if (modelSupportsDuration && job.duration) {
          await setVideoDuration(page, settingsOverlay, job.duration);
        }
        if (job.count) {
          await clickOverlayItem(settingsOverlay, `x${job.count}`);
        }
      } else {
        await clickOverlayItem(settingsOverlay, "Image");
        await page.waitForTimeout(250);
        if (job.model) {
          await selectDropdownOption(
            page,
            settingsOverlay,
            "button[aria-label='Select model family'], button[aria-label*='model' i]",
            job.model
          );
        }
        if (job.aspectRatio) {
          const arSelected = await selectDropdownOption(
            page,
            settingsOverlay,
            "button[aria-label^='Aspect ratio']",
            job.aspectRatio
          );
          if (!arSelected) {
            await clickOverlayItem(settingsOverlay, job.aspectRatio);
          }
        }
        if (/nano\s*banana\s*3/i.test(job.model || "") && nativeResolution) {
          await clickOverlayItem(settingsOverlay, nativeResolution);
        }
        if (/nano\s*banana\s*(3|2\.1)/i.test(job.model || "") && job.thinkingLevel) {
          const thinkingLabel =
            job.thinkingLevel.charAt(0).toUpperCase() + job.thinkingLevel.slice(1).toLowerCase();
          await clickOverlayItem(settingsOverlay, thinkingLabel);
        }
        if (job.count) {
          await clickOverlayItem(settingsOverlay, `x${job.count}`);
        }
      }

      // Pre-submit credit guard only when per-job maxCredits is explicitly specified
      await page.waitForTimeout(150);
      const { quote, warningVisible } = await readCreditQuoteFromOverlay(page);
      const maxCredits =
        job.maxCredits !== null &&
        job.maxCredits !== undefined &&
        Number.isFinite(Number(job.maxCredits)) &&
        Number(job.maxCredits) >= 0
          ? Number(job.maxCredits)
          : null;
      const liveCredits = store.getAccount().credits;
      const totalPlannedUpscaleCredits = upscalePerClipCredits * (job.count || 1);

      if (quote !== null) {
        estimatedCreditsCost = quote;
        const totalExpected = quote + totalPlannedUpscaleCredits;
        if (maxCredits !== null && totalExpected > maxCredits) {
          await closeSettingsOverlay(page);
          throw new FlowBrowserError(
            "CREDIT_CAP_EXCEEDED",
            totalPlannedUpscaleCredits > 0
              ? `预估总消耗 ${totalExpected} 积分（生成 ${quote} + ${upscaleTarget} 超分 ${totalPlannedUpscaleCredits}），超出单次上限 (${maxCredits} 积分)，已中止提交。`
              : `预估消耗 ${quote} 积分，超出单次上限 (${maxCredits} 积分)，已中止提交。`
          );
        }
        if (liveCredits !== null && totalExpected > liveCredits) {
          await closeSettingsOverlay(page);
          throw new FlowBrowserError(
            "INSUFFICIENT_CREDITS",
            totalPlannedUpscaleCredits > 0
              ? `当前剩余积分 (${liveCredits}) 不足以支付本次生成及 ${upscaleTarget} 超分 (${totalExpected} 积分)。`
              : `当前剩余积分 (${liveCredits}) 不足以支付本次生成 (${quote} 积分)。`
          );
        }
      }
      if (warningVisible) {
        await closeSettingsOverlay(page);
        throw new FlowBrowserError(
          "INSUFFICIENT_CREDITS",
          "Google Flow 页面提示积分不足或受限，已中止提交。"
        );
      }

      await closeSettingsOverlay(page);
    }

    assertNotAborted(signal);

    // Step 4: Clear prompt & attach reference images if any
    const clearBtn = page
      .locator("button.clear-button, button[aria-label='Clear prompt']")
      .first();
    if (await waitVisible(clearBtn, 450)) {
      await clearBtn.click({ timeout: 1500 }).catch(() => {});
      await page.waitForTimeout(200);
    }

    let uploadedMediaIds = new Set();
    if (validated.referenceImagePaths.length > 0 || validated.endFramePath) {
      const totalFiles =
        validated.referenceImagePaths.length + (validated.endFramePath ? 1 : 0);
      updateProgress("uploading", 35, `正在上传 ${totalFiles} 张参考图…`);
      uploadedMediaIds = await uploadReferenceFiles(page, {
        mode: job.mode,
        videoMode: job.videoMode,
        referenceImagePaths: validated.referenceImagePaths,
        endFramePath: validated.endFramePath,
        signal,
        projectId,
      });
      await dismissOverlays(page);
    }

    assertNotAborted(signal);

    // Step 5: Insert prompt & submit
    updateProgress("submitting", 50, "正在提交生成请求…");
    const finalPrompt = (job.optimizedPrompt && job.optimizedPrompt.trim()) || job.prompt;
    const promptProbe = finalPrompt.slice(0, Math.min(24, finalPrompt.length));
    const promptInput = page
      .locator(
        "flow-prompt-box .ProseMirror:visible, flow-prompt-box [contenteditable='true']:visible, [contenteditable='true']:visible, textarea:visible"
      )
      .first();
    await promptInput.waitFor({ state: "visible", timeout: 5000 });

    const ensurePromptInserted = async () => {
      for (let tryIdx = 0; tryIdx < 3; tryIdx++) {
        // Place caret at the very end of ProseMirror so we never click/overwrite an inline image chip
        await promptInput
          .evaluate((el) => {
            el.focus();
            if (el.isContentEditable) {
              const sel = window.getSelection();
              if (sel) {
                const range = document.createRange();
                range.selectNodeContents(el);
                range.collapse(false);
                sel.removeAllRanges();
                sel.addRange(range);
              }
            }
          })
          .catch(() => {});
        if (tryIdx > 0) {
          await promptInput.click({ timeout: 2000 }).catch(() => {});
          await page.keyboard.press("End").catch(() => {});
        }
        await page.keyboard.insertText(finalPrompt);
        await page.waitForTimeout(300);
        const present = await promptInput
          .evaluate((el, probe) => (el.value ?? el.innerText ?? "").includes(probe), promptProbe)
          .catch(() => false);
        if (present) return true;
        await page.keyboard.press("ArrowRight").catch(() => {});
        await page.keyboard.press("Space").catch(() => {});
      }
      return false;
    };
    await ensurePromptInserted();

    const existingDomUrls = new Set(
      await resolveMediaUrlsFromDom(page, job.mode, new Set())
    );
    const existingVideoThumbs = new Set(
      job.mode === "video" ? await resolveVideoTileThumbs(page) : []
    );

    // Exclude ALL pre-existing DOM media UUIDs + prompt-box attachment UUIDs + uploaded ref UUIDs
    // so async RPCs (e.g. Z9cAtf) never mistakenly capture a reference/existing tile as the new output!
    const promptBoxSrcs = await page
      .locator("flow-prompt-box img")
      .evaluateAll((imgs) => imgs.map((im) => im.getAttribute("src") || "").filter(Boolean))
      .catch(() => []);
    for (const s of [...existingDomUrls, ...promptBoxSrcs]) {
      const uId = extractUuidFromText(s, projectId);
      if (uId) uploadedMediaIds.add(uId);
    }

    const targetRpcSet = job.mode === "video" ? VIDEO_SUBMIT_RPCS : IMAGE_SUBMIT_RPCS;
    let capturedSubmitResponse = null;
    const observedPollMediaIds = new Set();
    const UUID_GLOBAL_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
    const onFlowRequest = (req) => {
      try {
        if (req.method() !== "POST" || !req.url().includes("batchexecute")) return;
        const url = req.url();
        const postData = req.postData() || "";
        if (
          !url.includes("jwpduf") &&
          !postData.includes("jwpduf") &&
          !url.includes("as29s") &&
          !postData.includes("as29s")
        ) {
          return;
        }
        let decoded = postData;
        try {
          decoded = decodeURIComponent(postData);
        } catch {
          // keep raw
        }
        const matches = decoded.match(UUID_GLOBAL_RE) || [];
        for (const id of matches) {
          if (id && id !== projectId) {
            observedPollMediaIds.add(id);
          }
        }
      } catch {
        // non-fatal
      }
    };
    page.on("request", onFlowRequest);
    try {

    const submitPromise = page
      .waitForResponse(
        async (res) => {
          if (!res.url().includes("batchexecute") || res.request().method() !== "POST") {
            return false;
          }
          const postData = res.request().postData() || "";
          for (const rpcId of targetRpcSet) {
            if (postData.includes(rpcId)) return true;
          }
          const qs = res.url();
          for (const rpcId of targetRpcSet) {
            if (qs.includes(rpcId)) return true;
          }
          return false;
        },
        { timeout: job.mode === "image" ? 120000 : 60000 }
      )
      .then(async (res) => {
        const text = await res.text().catch(() => "");
        return { status: res.status(), text };
      })
      .catch(() => null);

    const startBtn = page
      .locator("button[aria-label='Start generation']:visible, button[aria-label*='Generate' i]:visible")
      .first();
    await startBtn.waitFor({ state: "visible", timeout: 8000 });
    await page
      .waitForFunction(
        (el) => el && !el.disabled && el.getAttribute("aria-disabled") !== "true",
        await startBtn.elementHandle(),
        { timeout: 25000 }
      )
      .catch(() => {});

    await startBtn.click({ timeout: 8000 });
    if (signal) {
      let onAbort = null;
      const abortRace = new Promise((_, reject) => {
        if (signal.aborted) {
          reject(new FlowBrowserError("CANCELLED", "任务已取消"));
          return;
        }
        onAbort = () => reject(new FlowBrowserError("CANCELLED", "任务已取消"));
        signal.addEventListener("abort", onAbort, { once: true });
      });
      try {
        capturedSubmitResponse = await Promise.race([submitPromise, abortRace]);
      } finally {
        if (onAbort) {
          signal.removeEventListener("abort", onAbort);
        }
      }
    } else {
      capturedSubmitResponse = await submitPromise;
    }
    assertNotAborted(signal);

    if (!capturedSubmitResponse) {
      const challengeAfterClick = await browserMgr.detectChallengeOrAuthWall(page);
      if (challengeAfterClick.blocked) {
        store.setAuthStatus({
          status: challengeAfterClick.authStatus,
          notes: challengeAfterClick.message,
        });
        throw new FlowBrowserError(challengeAfterClick.code, challengeAfterClick.message);
      }
      throw new FlowBrowserError(
        "GENERATION_TIMEOUT",
        "点击 Start generation 后未捕获到生成 RPC 响应，请检查网络代理或页面状态。"
      );
    }

    const parsedSubmit = parseBatchExecuteResponse(capturedSubmitResponse.text);
    const submitErr = classifyPublicError(parsedSubmit.errors, capturedSubmitResponse.text);
    if (submitErr) {
      if (submitErr.code === "CAPTCHA_OR_CHALLENGE") {
        store.setAuthStatus({ status: "needs_attention", notes: submitErr.message });
      }
      throw new FlowBrowserError(submitErr.code, submitErr.message);
    }

    let mediaIds = [];
    let mediaUrls = [];
    for (const frame of parsedSubmit.frames) {
      if (targetRpcSet.has(frame.rpcId) && frame.data) {
        const extracted = extractGenerationMedia(frame.data);
        mediaIds.push(...extracted.mediaIds);
        mediaUrls.push(...extracted.urls);
      }
    }
    // Fallback: scan all frames if model used a newer/alternate RPC ID
    if (mediaIds.length === 0 && mediaUrls.length === 0) {
      for (const frame of parsedSubmit.frames) {
        if (frame.data) {
          const extracted = extractGenerationMedia(frame.data);
          mediaIds.push(...extracted.mediaIds);
          mediaUrls.push(...extracted.urls);
        }
      }
    }
    const isUploadedRefUrl = (u) => {
      if (!u) return false;
      if (existingDomUrls.has(u)) return true;
      return [...uploadedMediaIds].some((uid) => uid && String(u).includes(uid));
    };
    mediaIds = [...new Set(mediaIds)].filter(
      (id) => id && id !== projectId && !uploadedMediaIds.has(id)
    );
    mediaUrls = filterModeMediaUrls(mediaUrls, job.mode).filter((u) => !isUploadedRefUrl(u));

    if (store.getJob(job.id) && mediaIds.length > 0) {
      store.updateJob({ jobId: job.id, mediaIds });
    }

    // Step 6: Video polling via jwpduf + DOM hover fallback (supports Veo & Omni models)
    if (job.mode === "video" && mediaUrls.length === 0) {
      const targetVideoCount = Math.max(1, Number(job.count || 1));
      updateProgress("generating", 60, "视频正在队列渲染中…");
      const deadline = Date.now() + VIDEO_POLL_TIMEOUT_MS;
      let pollCount = 0;

      if (job.mode === "video") {
        // Merge any mediaIds observed from Flow's own jwpduf poll requests (immune to CDP res.text() failures)
        if (mediaIds.length === 0 && observedPollMediaIds.size > 0) {
          mediaIds = [...observedPollMediaIds];
          if (store.getJob(job.id)) {
            store.updateJob({ jobId: job.id, mediaIds });
          }
        }
      }

      while (Date.now() < deadline) {
        if (mediaIds.length === 0 && observedPollMediaIds.size > 0) {
          mediaIds = [...observedPollMediaIds];
          if (store.getJob(job.id)) {
            store.updateJob({ jobId: job.id, mediaIds });
          }
        }
        if (signal?.aborted) {
          if (mediaIds.length > 0) {
            await browserMgr
              .callBatchExecute(page, "CK0Pk", [mediaIds.map((id) => [id])], {
                sourcePath: `/project/${projectId}`,
              })
              .catch(() => {});
          }
          throw new FlowBrowserError("CANCELLED", "任务已取消");
        }

        await sleepAbortable(VIDEO_POLL_INTERVAL_MS, signal).catch(async (err) => {
          if (err?.code === "CANCELLED" && mediaIds.length > 0) {
            await browserMgr
              .callBatchExecute(page, "CK0Pk", [mediaIds.map((id) => [id])], {
                sourcePath: `/project/${projectId}`,
              })
              .catch(() => {});
          }
          throw err;
        });

        pollCount += 1;
        const pct = Math.min(88, 60 + pollCount * 2);
        updateProgress("generating", pct, `正在渲染视频 (第 ${pollCount} 次轮询)…`);

        if (mediaIds.length > 0) {
          const pollRes = await browserMgr
            .callBatchExecute(page, "jwpduf", [null, null, mediaIds.map((id) => [id])], {
              sourcePath: `/project/${projectId}`,
            })
            .catch(() => null);

          if (pollRes) {
            const pollErr = classifyPublicError(pollRes.errors, pollRes.rawText);
            if (pollErr) {
              if (pollErr.code === "CAPTCHA_OR_CHALLENGE") {
                store.setAuthStatus({ status: "needs_attention", notes: pollErr.message });
              }
              throw new FlowBrowserError(pollErr.code, pollErr.message);
            }

            if (pollRes.rpcResult?.data) {
              const vStat = extractVideoStatusFromJwpduf(pollRes.rpcResult.data);
              const vErr = classifyPublicError(vStat.publicErrors);
              if (vErr) {
                throw new FlowBrowserError(vErr.code, vErr.message);
              }
              if (vStat.urls.length > 0) {
                mediaUrls = filterModeMediaUrls([...mediaUrls, ...vStat.urls], "video");
              }
              if (vStat.failed && mediaUrls.length === 0) {
                throw new FlowBrowserError("POLICY_BLOCKED", "视频生成失败或被策略拒绝。");
              }
            }
          }

          // Query as29s directly for each mediaId on every poll (fast in-page fetch; returns flow-content.google/video/<id> as soon as rendering finishes)
          if (mediaUrls.length < targetVideoCount) {
            for (const id of mediaIds) {
              const mediaRes = await browserMgr
                .callBatchExecute(page, "as29s", [id], { sourcePath: `/project/${projectId}` })
                .catch(() => null);
              if (mediaRes) {
                const mediaErr = classifyPublicError(mediaRes.errors, mediaRes.rawText);
                if (mediaErr) {
                  if (mediaErr.code === "CAPTCHA_OR_CHALLENGE") {
                    store.setAuthStatus({ status: "needs_attention", notes: mediaErr.message });
                  }
                  throw new FlowBrowserError(mediaErr.code, mediaErr.message);
                }
                if (mediaRes.rpcResult?.data) {
                  const ex = extractGenerationMedia(mediaRes.rpcResult.data);
                  const vidUrls = filterModeMediaUrls(ex.urls, "video");
                  if (vidUrls.length > 0) {
                    mediaUrls = [...new Set([...mediaUrls, ...vidUrls])];
                  }
                }
              }
            }
          }

          if (mediaUrls.length >= targetVideoCount) {
            break;
          }
        }

        // Only run DOM hover fallback when we don't have mediaIds yet (avoids 25s/poll hover overhead)
        if (mediaIds.length === 0) {
          const hoverUrls = await resolveVideoUrlsWithHover(page, existingDomUrls, existingVideoThumbs);
          if (hoverUrls.length > 0) {
            mediaUrls = filterModeMediaUrls([...mediaUrls, ...hoverUrls], "video");
            if (mediaUrls.length >= targetVideoCount) {
              break;
            }
          }
        }
      }

      if (mediaUrls.length === 0) {
        for (const id of mediaIds) {
          const mediaRes = await browserMgr
            .callBatchExecute(page, "as29s", [id], { sourcePath: `/project/${projectId}` })
            .catch(() => null);
          if (mediaRes) {
            const mediaErr = classifyPublicError(mediaRes.errors, mediaRes.rawText);
            if (mediaErr) {
              if (mediaErr.code === "CAPTCHA_OR_CHALLENGE") {
                store.setAuthStatus({ status: "needs_attention", notes: mediaErr.message });
              }
              throw new FlowBrowserError(mediaErr.code, mediaErr.message);
            }
            if (mediaRes.rpcResult?.data) {
              const ex = extractGenerationMedia(mediaRes.rpcResult.data);
              mediaUrls.push(...ex.urls);
            }
          }
        }
        if (mediaUrls.length === 0) {
          const domUrls = await resolveVideoUrlsWithHover(page, existingDomUrls, existingVideoThumbs);
          mediaUrls.push(...domUrls);
        }
      }

      if (mediaUrls.length === 0) {
        throw new FlowBrowserError(
          "GENERATION_TIMEOUT",
          "视频生成超时（超过 10 分钟仍未返回成品链接）。"
        );
      }

      if (mediaIds.length === 0 && mediaUrls.length > 0) {
        const extractedFromUrls = [
          ...new Set(mediaUrls.map((u) => extractUuidFromText(u, projectId)).filter(Boolean)),
        ];
        if (extractedFromUrls.length > 0) {
          mediaIds = extractedFromUrls;
          if (store.getJob(job.id)) {
            store.updateJob({ jobId: job.id, mediaIds });
          }
        }
      }
    }

    // Image async polling & fallback URL resolution (as29s / jwpduf / DOM tiles / redirect endpoint)
    if (job.mode === "image" && mediaUrls.length === 0) {
      const targetCount = Math.max(1, Number(job.count || 1));
      const imgDeadline = Date.now() + 120000;
      let imgPoll = 0;

      while (Date.now() < imgDeadline) {
        assertNotAborted(signal);
        imgPoll += 1;
        const pct = Math.min(86, 55 + imgPoll * 3);
        updateProgress("generating", pct, `正在等待图片渲染完成 (第 ${imgPoll} 次检查)…`);

        for (const id of mediaIds) {
          const mediaRes = await browserMgr
            .callBatchExecute(page, "as29s", [id], { sourcePath: `/project/${projectId}` })
            .catch(() => null);
          if (mediaRes) {
            const mediaErr = classifyPublicError(mediaRes.errors, mediaRes.rawText);
            if (mediaErr) {
              if (mediaErr.code === "CAPTCHA_OR_CHALLENGE") {
                store.setAuthStatus({ status: "needs_attention", notes: mediaErr.message });
              }
              throw new FlowBrowserError(mediaErr.code, mediaErr.message);
            }
            if (mediaRes.rpcResult?.data) {
              const ex = extractGenerationMedia(mediaRes.rpcResult.data);
              mediaUrls.push(...ex.urls);
            }
          }
        }

        if (mediaUrls.length === 0 && mediaIds.length > 0) {
          const pollRes = await browserMgr
            .callBatchExecute(page, "jwpduf", [null, null, mediaIds.map((id) => [id])], {
              sourcePath: `/project/${projectId}`,
            })
            .catch(() => null);
          if (pollRes?.rpcResult?.data) {
            const st = extractVideoStatusFromJwpduf(pollRes.rpcResult.data);
            const stErr = classifyPublicError(st.publicErrors);
            if (stErr) {
              throw new FlowBrowserError(stErr.code, stErr.message);
            }
            if (st.failed) {
              throw new FlowBrowserError("POLICY_BLOCKED", "图片生成失败或被策略拒绝。");
            }
            if (st.urls.length > 0) {
              mediaUrls.push(...st.urls);
            }
          }
        }

        const domUrls = (await resolveMediaUrlsFromDom(page, "image", existingDomUrls)).filter(
          (u) => !isUploadedRefUrl(u)
        );
        if (domUrls.length > 0) {
          mediaUrls.push(...domUrls);
        }

        mediaUrls = [...new Set(mediaUrls)].filter((u) => !isUploadedRefUrl(u));
        if (mediaUrls.length >= targetCount) {
          break;
        }
        if (mediaUrls.length > 0 && imgPoll >= 2) {
          // Give a brief moment for any remaining batch images, then proceed
          await sleepAbortable(2000, signal);
          const extraDom = (await resolveMediaUrlsFromDom(page, "image", existingDomUrls)).filter(
            (u) => !isUploadedRefUrl(u)
          );
          mediaUrls = [...new Set([...mediaUrls, ...extraDom])];
          break;
        }

        await sleepAbortable(2500, signal);
      }

      if (mediaUrls.length === 0 && mediaIds.length > 0) {
        for (const id of mediaIds) {
          mediaUrls.push(
            `https://labs.google/fx/api/trpc/media.getMediaUrlRedirect?name=${encodeURIComponent(id)}`
          );
        }
      }
    }

    mediaUrls = [...new Set(mediaUrls)];
    if (mediaUrls.length === 0) {
      throw new FlowBrowserError(
        "DOWNLOAD_FAILED",
        "生成完成但未找到可下载的媒体 URL。"
      );
    }

    // Step 7: Download outputs
    assertNotAborted(signal);
    updateProgress("downloading", 90, `正在下载 ${mediaUrls.length} 个媒体文件…`);

    const outputDir = state.settings.outputDir || store.defaultOutputDir;
    fs.mkdirSync(outputDir, { recursive: true });
    const outputPaths = [];

    try {
      for (let idx = 0; idx < mediaUrls.length; idx++) {
        assertNotAborted(signal);
        const url = mediaUrls[idx];
        const resp = await browserMgr.downloadMedia(page, url, { timeoutMs: 90000, retries: 2 });
        assertNotAborted(signal);
        if (!resp.ok) {
          throw new FlowBrowserError(
            "DOWNLOAD_FAILED",
            `媒体下载返回 HTTP ${resp.status}`
          );
        }
        const headers = resp.headers || {};
        const contentType = headers["content-type"] || "";
        const ctLower = contentType.toLowerCase();
        if (ctLower.includes("text/html") || ctLower.includes("application/json")) {
          throw new FlowBrowserError(
            "DOWNLOAD_FAILED",
            `媒体下载返回无效内容类型: ${contentType}`
          );
        }
        if (job.mode === "video" && contentType && !ctLower.includes("video/")) {
          throw new FlowBrowserError(
            "DOWNLOAD_FAILED",
            `视频下载返回非视频 MIME 类型: ${contentType}`
          );
        }
        const body = resp.body;
        if (!body || body.length === 0) {
          throw new FlowBrowserError("DOWNLOAD_FAILED", "下载到的媒体文件内容为空。");
        }

        const ext = extFromContentType(contentType, job.mode);
        const filename = `${job.id}_${idx + 1}${ext}`;
        const destPath = path.join(outputDir, filename);
        fs.writeFileSync(destPath, body);
        outputPaths.push(destPath);
      }
    } catch (err) {
      for (const p of outputPaths) {
        try {
          if (fs.existsSync(p)) fs.unlinkSync(p);
        } catch {
          // ignore partial file cleanup failure
        }
      }
      throw err;
    }

    // Finalize 1-to-1 mediaIds aligned with mediaUrls whenever URLs contain Flow media UUIDs
    const urlDerivedIds = mediaUrls.map((u) => extractUuidFromText(u, projectId));
    if (
      urlDerivedIds.length > 0 &&
      urlDerivedIds.length === outputPaths.length &&
      urlDerivedIds.every(Boolean)
    ) {
      mediaIds = urlDerivedIds;
    } else {
      mediaIds = [
        ...new Set([
          ...urlDerivedIds.filter(Boolean),
          ...mediaIds,
          ...observedPollMediaIds,
        ]),
      ].filter((id) => id && id !== projectId);
    }
    if (store.getJob(job.id) && (mediaIds.length > 0 || outputPaths.length > 0)) {
      store.updateJob({
        jobId: job.id,
        ...(mediaIds.length > 0 ? { mediaIds } : {}),
        ...(outputPaths.length > 0 ? { outputPaths } : {}),
      });
    }

    // Step 8: Optional Stage-2 native Google Flow Upscale (Image 2K/4K, Video 1080p/4K)
    if (upscaleTarget && outputPaths.length > 0) {
      assertNotAborted(signal);
      updateProgress(
        "upscaling",
        93,
        `基础输出已保存，正在调用 Google Flow 原生超分至 ${upscaleTarget}…`
      );
      for (let idx = 0; idx < outputPaths.length; idx++) {
        assertNotAborted(signal);
        const baseFile = outputPaths[idx];
        const targetMediaId = mediaIds[idx] || "";
        const parsedBase = path.parse(baseFile);
        const upscaledDest = path.join(
          outputDir,
          `${parsedBase.name}_${upscaleTarget.toLowerCase()}${parsedBase.ext}`
        );
        try {
          const upRes = await upscaleTileOnPage(page, {
            browserMgr,
            mode: job.mode,
            projectId,
            mediaId: targetMediaId,
            tileIndex: idx,
            targetResolution: upscaleTarget,
            destPath: upscaledDest,
            signal,
          });
          if (upRes?.savedPath && fs.existsSync(upRes.savedPath)) {
            outputPaths[idx] = upRes.savedPath;
            estimatedCreditsCost += upscalePerClipCredits;
            try {
              if (baseFile !== upRes.savedPath && fs.existsSync(baseFile)) {
                fs.unlinkSync(baseFile);
              }
            } catch {
              // keep base file if cleanup fails
            }
          }
        } catch (upErr) {
          if (
            upErr?.code === "CANCELLED" ||
            upErr?.code === "AUTH_REQUIRED" ||
            upErr?.code === "CAPTCHA_OR_CHALLENGE" ||
            upErr?.code === "NEEDS_ATTENTION"
          ) {
            throw upErr;
          }
          // Preserve paid Stage-1 base output if Stage-2 upscaler is unavailable on this tier/clip
          if (store.getJob(job.id)) {
            store.updateJob({
              jobId: job.id,
              resolution: nativeResolution || (job.mode === "video" ? "720p" : "1k"),
            });
          }
          updateProgress(
            "downloading",
            96,
            `基础输出已保留，${upscaleTarget} 自动超分未完成：${upErr?.message || "不可用"}`
          );
          break;
        }
      }
    }

    return {
      outputPaths,
      mediaIds,
      creditsCost: estimatedCreditsCost,
      projectId,
    };
    } finally {
      page.off("request", onFlowRequest);
    }
  });
}

async function findMediaTileLocator(page, { mode, mediaId = "", tileIndex = 0 }) {
  const tileSelector =
    mode === "video"
      ? "flow-video-tile, [data-testid*='video-tile']"
      : "flow-image-tile, flow-media-tile, [data-testid*='image-tile']";

  const tiles = page.locator(tileSelector);
  const count = await tiles.count().catch(() => 0);
  if (count === 0) return null;

  const wantId = String(mediaId || "").trim().toLowerCase();
  if (wantId) {
    for (let i = 0; i < Math.min(count, 40); i++) {
      const tile = tiles.nth(i);
      const matched = await tile
        .evaluate((el, id) => {
          const html = (el.outerHTML || "").toLowerCase();
          if (html.includes(id)) return true;
          for (const node of el.querySelectorAll("img, video, source, a")) {
            const src = (
              node.getAttribute("src") ||
              node.getAttribute("href") ||
              node.currentSrc ||
              ""
            ).toLowerCase();
            if (src.includes(id)) return true;
          }
          return false;
        }, wantId)
        .catch(() => false);
      if (matched) return tile;
    }
  }

  const clampedIdx = Math.max(0, Math.min(count - 1, Number(tileIndex) || 0));
  return tiles.nth(clampedIdx);
}

async function openDownloadMenuForTile(page, tile) {
  await tile.scrollIntoViewIfNeeded().catch(() => {});
  await tile.hover({ timeout: 2500 }).catch(() => {});
  await page.waitForTimeout(450);

  const downloadBtnSelectors = [
    "button[aria-label*='Download' i]",
    "button:has(mat-icon:text-is('download'))",
    "button:has-text('Download')",
  ];

  for (const sel of downloadBtnSelectors) {
    const btn = tile.locator(sel).first();
    if (await waitVisible(btn, 1200)) {
      await btn.click({ timeout: 2500 });
      const menu = page
        .locator(".cdk-overlay-pane:visible")
        .filter({
          has: page.locator("[role='menuitem'], [role='option'], button"),
        })
        .last();
      if (await waitVisible(menu, 3500)) {
        return menu;
      }
    }
  }

  // Fallback: open tile's "More options" menu and click Download submenu
  const moreBtn = tile
    .locator("button[aria-label*='More' i], button:has(mat-icon:text-is('more_vert'))")
    .first();
  if (await waitVisible(moreBtn, 1500)) {
    await moreBtn.click({ timeout: 2500 });
    const moreMenu = page.locator(".cdk-overlay-pane:visible").last();
    if (await waitVisible(moreMenu, 3000)) {
      const clickedDl = await clickOverlayItem(moreMenu, "Download");
      if (clickedDl) {
        await page.waitForTimeout(300);
        const subMenu = page.locator(".cdk-overlay-pane:visible").last();
        if (await waitVisible(subMenu, 3000)) {
          return subMenu;
        }
      }
    }
  }

  return null;
}

async function upscaleTileOnPage(
  page,
  {
    browserMgr,
    mode,
    projectId,
    mediaId = "",
    tileIndex = 0,
    targetResolution,
    destPath,
    signal,
  }
) {
  assertNotAborted(signal);
  const wantLabel = String(targetResolution || "").trim();
  const wantLower = wantLabel.toLowerCase();

  // Wait briefly for freshly generated tiles to settle in DOM
  await page.waitForTimeout(600);
  const tile = await findMediaTileLocator(page, { mode, mediaId, tileIndex });
  if (!tile) {
    throw new FlowBrowserError(
      "UPSCALE_UNAVAILABLE",
      `在项目页中未定位到可超分的 ${mode === "video" ? "视频" : "图片"} 素材卡片。`
    );
  }

  const menu = await openDownloadMenuForTile(page, tile);
  if (!menu) {
    throw new FlowBrowserError(
      "UPSCALE_UNAVAILABLE",
      "未能打开 Google Flow 素材下载/超分菜单，页面结构可能已变更。"
    );
  }

  // Inspect menu items for target resolution (e.g. "4K", "2K", "1080p", "720p")
  const matchInfo = await menu.evaluate((pane, target) => {
    const stripIcons = (el) => {
      const clone = el.cloneNode(true);
      for (const icon of clone.querySelectorAll("mat-icon, .mat-icon, svg")) {
        icon.remove();
      }
      return (clone.textContent || "").replace(/\s+/g, " ").trim();
    };
    const items = Array.from(
      pane.querySelectorAll("[role='menuitem'], [role='option'], button")
    );
    const list = items.map((el, i) => {
      const rect = el.getBoundingClientRect();
      const text = stripIcons(el);
      const disabled =
        Boolean(el.disabled) || el.getAttribute("aria-disabled") === "true";
      return {
        i,
        visible: rect.width > 0 && rect.height > 0,
        text,
        lower: text.toLowerCase(),
        disabled,
      };
    });
    const visible = list.filter((x) => x.visible);
    const hit = visible.find(
      (x) =>
        x.lower === target ||
        x.lower.startsWith(`${target} `) ||
        new RegExp(`\\b${target.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(
          x.text
        )
    );
    return { hit: hit || null, options: visible.map((x) => x.text) };
  }, wantLower);

  if (!matchInfo?.hit) {
    await page.keyboard.press("Escape").catch(() => {});
    throw new FlowBrowserError(
      "UPSCALE_UNAVAILABLE",
      `当前素材的下载菜单未提供 ${wantLabel} 超分选项（可用项：${(matchInfo?.options || []).join(" / ") || "无"}）。`
    );
  }
  if (matchInfo.hit.disabled) {
    await page.keyboard.press("Escape").catch(() => {});
    throw new FlowBrowserError(
      "UPSCALE_UNAVAILABLE",
      `当前账号等级或积分无法触发 ${wantLabel} 超分（${matchInfo.hit.text}）。`
    );
  }

  // Track upsample RPC errors (captcha/credits/policy) & upscaled media URLs concurrently with download event
  let rpcError = null;
  let capturedUpscaledUrl = "";
  const onResp = async (res) => {
    try {
      const u = res.url();
      if (u.includes("/_/BoqLabsAiSandboxUi/data/batchexecute")) {
        const txt = await res.text().catch(() => "");
        if (!txt) return;
        const parsed = parseBatchExecuteResponse(txt);
        const errInfo = classifyPublicError(parsed.errors || []);
        if (errInfo && !rpcError) {
          rpcError = new FlowBrowserError(errInfo.code, errInfo.message);
          return;
        }
        if (parsed.byRpcId?.p0UkFb?.data) {
          const ex = extractGenerationMedia(parsed.byRpcId.p0UkFb.data);
          if (ex.urls.length > 0 && !capturedUpscaledUrl) {
            capturedUpscaledUrl = ex.urls[0];
          }
        }
        if (parsed.byRpcId?.jwpduf?.data) {
          const st = extractVideoStatusFromJwpduf(parsed.byRpcId.jwpduf.data);
          const stErr = classifyPublicError(st.publicErrors);
          if (stErr && !rpcError) {
            rpcError = new FlowBrowserError(stErr.code, stErr.message);
          } else if (st.urls.length > 0) {
            capturedUpscaledUrl = st.urls[0];
          }
        }
      }
    } catch {
      // non-fatal observer error
    }
  };

  page.on("response", onResp);
  const downloadPromise = page
    .waitForEvent("download", { timeout: mode === "video" ? 240000 : 90000 })
    .catch(() => null);

  try {
    const targetItem = menu
      .locator("[role='menuitem'], [role='option'], button")
      .nth(matchInfo.hit.i);
    await targetItem.click({ timeout: 3000 });

    const deadline = Date.now() + (mode === "video" ? 240000 : 90000);
    let downloadObj = null;

    // Race browser download event against abort signal & RPC errors
    while (Date.now() < deadline) {
      assertNotAborted(signal);
      if (rpcError) throw rpcError;

      const settled = await Promise.race([
        downloadPromise.then((d) => ({ kind: "download", download: d })),
        sleepAbortable(1500, signal).then(() => ({ kind: "tick" })),
      ]);

      if (settled.kind === "download") {
        downloadObj = settled.download;
        break;
      }
    }

    if (rpcError) throw rpcError;

    if (downloadObj) {
      const suggestedExt = path.extname(downloadObj.suggestedFilename() || "");
      const finalPath = suggestedExt
        ? path.join(path.dirname(destPath), `${path.parse(destPath).name}${suggestedExt}`)
        : destPath;
      fs.mkdirSync(path.dirname(finalPath), { recursive: true });
      await downloadObj.saveAs(finalPath);
      const st = fs.existsSync(finalPath) ? fs.statSync(finalPath) : null;
      if (!st || st.size === 0) {
        throw new FlowBrowserError("DOWNLOAD_FAILED", `${wantLabel} 超分下载文件为空。`);
      }
      return { savedPath: finalPath, bytes: st.size };
    }

    if (capturedUpscaledUrl) {
      const resp = await browserMgr.downloadMedia(page, capturedUpscaledUrl, {
        timeoutMs: 90000,
        retries: 2,
      });
      if (resp.ok && resp.body && resp.body.length > 0) {
        const ext = extFromContentType(resp.headers?.["content-type"] || "", mode);
        const finalPath = path.join(path.dirname(destPath), `${path.parse(destPath).name}${ext}`);
        fs.mkdirSync(path.dirname(finalPath), { recursive: true });
        fs.writeFileSync(finalPath, resp.body);
        return { savedPath: finalPath, bytes: resp.body.length };
      }
    }

    throw new FlowBrowserError(
      "UPSCALE_TIMEOUT",
      `等待 Google Flow ${wantLabel} 超分导出超时，请稍后在项目素材库点击“同步项目素材”拉取结果。`
    );
  } finally {
    page.off("response", onResp);
  }
}

export async function executeFlowUpscale({
  browserMgr,
  store,
  jobId,
  outputPath = "",
  targetResolution,
  maxCredits = null,
  signal,
}) {
  const job = store.getJob(jobId);
  if (!job) {
    throw new FlowBrowserError("NOT_FOUND", `未找到任务 ${jobId}`);
  }
  const mode = job.mode === "video" ? "video" : "image";
  const normalizedTarget = normalizeResolution(targetResolution, mode);
  const displayTarget =
    normalizedTarget === "4k"
      ? "4K"
      : normalizedTarget === "2k"
        ? "2K"
        : normalizedTarget === "1080p"
          ? "1080p"
          : normalizedTarget === "720p"
            ? "720p"
            : "";

  if (
    !displayTarget ||
    (mode === "image" && !["2K", "4K"].includes(displayTarget)) ||
    (mode === "video" && !["720p", "1080p", "4K"].includes(displayTarget))
  ) {
    throw new FlowBrowserError(
      "INVALID_ARGUMENT",
      mode === "video"
        ? `视频超分仅支持 720p / 1080p / 4K（收到: ${targetResolution}）。`
        : `图片超分仅支持 2K / 4K（收到: ${targetResolution}）。`
    );
  }

  const expectedCredits = estimateUpscaleCredits(mode, displayTarget);
  const liveCredits = store.getAccount().credits;
  const creditCap =
    maxCredits !== null && maxCredits !== undefined && Number.isFinite(Number(maxCredits))
      ? Number(maxCredits)
      : null;

  if (creditCap !== null && expectedCredits > creditCap) {
    throw new FlowBrowserError(
      "CREDIT_CAP_EXCEEDED",
      `${displayTarget} 超分预估消耗 ${expectedCredits} 积分，超出上限 (${creditCap} 积分)。`
    );
  }
  if (liveCredits !== null && expectedCredits > liveCredits) {
    throw new FlowBrowserError(
      "INSUFFICIENT_CREDITS",
      `当前剩余积分 (${liveCredits}) 不足以支付 ${displayTarget} 超分 (${expectedCredits} 积分)。`
    );
  }

  const outputs = Array.isArray(job.outputs) ? job.outputs : [];
  let targetIdx = 0;
  if (outputPath) {
    const absWant = path.resolve(outputPath);
    const found = outputs.findIndex((o) => o && path.resolve(o.path) === absWant);
    if (found >= 0) targetIdx = found;
  }
  const mediaIds = Array.isArray(job.mediaIds) ? job.mediaIds : [];
  const targetMediaId = mediaIds[targetIdx] || mediaIds[0] || "";
  const state = store.getState();
  const projectId =
    String(job.projectId || state.account?.activeProjectId || "").trim();
  if (!projectId) {
    throw new FlowBrowserError(
      "UI_DRIFT",
      "该任务缺少所属项目 ID，无法在 Google Flow 项目页定位原素材进行超分。"
    );
  }

  const outputDir = state.settings.outputDir || store.defaultOutputDir;
  fs.mkdirSync(outputDir, { recursive: true });
  const baseOut = outputs[targetIdx]?.path || path.join(outputDir, `${job.id}_${targetIdx + 1}.${mode === "video" ? "mp4" : "png"}`);
  const parsedBase = path.parse(baseOut);
  const cleanStem = parsedBase.name.replace(/_(4k|2k|1080p|720p)$/i, "");
  const destPath = path.join(
    outputDir,
    `${cleanStem}_${displayTarget.toLowerCase()}${parsedBase.ext || (mode === "video" ? ".mp4" : ".png")}`
  );

  return browserMgr.runExclusive(async () => {
    assertNotAborted(signal);
    const { page } = await browserMgr.ensureStarted();
    const flowOrigin = new URL(
      String(state.settings.flowUrl || "https://flow.google.com")
    ).origin;

    await browserMgr._gotoTarget(page, `${flowOrigin}/project/${projectId}?hl=en`, 30000);
    const authCheck = await browserMgr.detectChallengeOrAuthWall(page);
    if (authCheck.blocked) {
      store.setAuthStatus({ status: authCheck.authStatus, notes: authCheck.message });
      store.updateAccount({ lastError: authCheck.message });
      throw new FlowBrowserError(authCheck.code, authCheck.message);
    }

    try {
      await page.waitForFunction(
        () => Boolean(window.grecaptcha && window.grecaptcha.enterprise),
        { timeout: 12000 }
      );
      store.updateAccount({ recaptchaReady: true, lastError: "" });
    } catch {
      const msg =
        "无法加载 Google reCAPTCHA Enterprise，无法触发超分。请检查代理设置或网络连接。";
      store.updateAccount({ recaptchaReady: false, lastError: msg });
      throw new FlowBrowserError("RECAPTCHA_UNAVAILABLE", msg);
    }

    await dismissOverlays(page);

    const upRes = await upscaleTileOnPage(page, {
      browserMgr,
      mode,
      projectId,
      mediaId: targetMediaId,
      tileIndex: targetIdx,
      targetResolution: displayTarget,
      destPath,
      signal,
    });

    const nextOutputs = outputs.map((o) => ({ ...o }));
    const nextEntry = {
      path: upRes.savedPath,
      filename: path.basename(upRes.savedPath),
      mimeType: mode === "video" ? "video/mp4" : "image/png",
      resolution: normalizedTarget,
    };
    if (targetIdx < nextOutputs.length) {
      nextOutputs[targetIdx] = nextEntry;
    } else {
      nextOutputs.push(nextEntry);
    }

    const updated = store.updateJob({
      jobId: job.id,
      outputs: nextOutputs,
      resolution: normalizedTarget,
      creditsCost: (job.creditsCost || 0) + expectedCredits,
    });

    await browserMgr.refreshCreditsIfWarm().catch(() => {});

    return {
      upscaledPath: upRes.savedPath,
      targetResolution: normalizedTarget,
      displayResolution: displayTarget,
      creditsCost: expectedCredits,
      job: updated.job,
      state: store.getState(),
    };
  });
}
