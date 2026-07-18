// Asset Vision OCR utilities
//
// OCR parsing and engine helpers are exposed through this namespace so import
// flows can share one focused module without keeping OCR logic in app.js.
window.AssetVisionOcr = (() => {
  const OCR_TIMEOUT_MS = 20000;
  const SAISON_AMOUNT_WHITELIST = "0123456789,";
  const SAISON_DATE_WHITELIST = "0123456789/";
  const MAX_CANVAS_PIXELS = 4000000;
  const MAX_CANVAS_EDGE = 4096;
  const ALLOWED_LANGUAGE_MODES = new Set(["jpn", "jpn+eng"]);
  const PUBLIC_ERROR_CODES = new Set(["TIMEOUT", "ENGINE", "WORKER_INIT", "WORKER_SECURITY", "WORKER_LOAD", "WORKER_WASM", "WORKER_MEMORY", "CORE", "LANGUAGE", "RECOGNIZE", "UNKNOWN"]);
  const RETRYABLE_WORKER_CODES = new Set(["WORKER_INIT", "WORKER_LOAD"]);
  let executionVersion = 0;
  let serialExecution = Promise.resolve();
  let activeWorker = null;

  function parseAmountInput(v) {
    const s = String(v || "")
      .replace(/[￥¥円,，\s]/g, "")
      .replace(/[０-９]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0));
    if (!/^\d+$/.test(s)) return null;
    return Number(s);
  }

  function normalizeOcrText(text) {
    let normalized = String(text || "")
      .replace(/[０-９]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
      .replace(/[／]/g, "/")
      .replace(/[－ー―]/g, "-")
      .replace(/[，]/g, ",");
    const japaneseSeparatedBySpaces = /([\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}])[ \t　]+([\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}])/gu;
    let compacted = normalized.replace(japaneseSeparatedBySpaces, "$1$2");
    while (compacted !== normalized) {
      normalized = compacted;
      compacted = normalized.replace(japaneseSeparatedBySpaces, "$1$2");
    }
    return normalized;
  }

  function toIsoDate(y, m, d) {
    const yy = Number(y), mm = Number(m), dd = Number(d);
    if (!yy || !mm || !dd || mm < 1 || mm > 12 || dd < 1 || dd > 31) return null;
    const dt = new Date(yy, mm - 1, dd);
    if (dt.getFullYear() !== yy || dt.getMonth() + 1 !== mm || dt.getDate() !== dd) return null;
    return `${yy}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
  }

  function extractCommonBaseDate(text) {
    const normalized = normalizeOcrText(text).replace(/\s+/g, " ");
    let m = normalized.match(/(20\d{2})\s*[\/\-.年]\s*(\d{1,2})\s*[\/\-.月]\s*(\d{1,2})\s*(?:日)?\s*現在/);
    if (m) return toIsoDate(m[1], m[2], m[3]);
    m = normalized.match(/現在\s*(20\d{2})\s*[\/\-.年]\s*(\d{1,2})\s*[\/\-.月]\s*(\d{1,2})/);
    if (m) return toIsoDate(m[1], m[2], m[3]);
    m = normalized.match(/(?:基準日|評価基準日|基準年月日|年月日)[^0-9]*(20\d{2})\s*[\/\-.年]\s*(\d{1,2})\s*[\/\-.月]\s*(\d{1,2})/);
    if (m) return toIsoDate(m[1], m[2], m[3]);
    m = normalized.match(/(20\d{2})\s*[\/\-.年]\s*(\d{1,2})\s*[\/\-.月]\s*(\d{1,2})\s*(?:日)?\s*(?:基準|時点)/);
    if (m) return toIsoDate(m[1], m[2], m[3]);
    return null;
  }

  function isCompactDateNumber(v) {
    const s = String(v);
    if (!/^20\d{6}$/.test(s)) return false;
    return toIsoDate(s.slice(0, 4), s.slice(4, 6), s.slice(6, 8)) != null;
  }

  function numberCandidates(text) {
    const normalized = normalizeOcrText(text);
    const nums = normalized.match(/\d{1,3}(?:\s*,\s*\d{3})+|\d{6,}/g) || [];
    return nums
      .map(n => Number(n.replace(/[\s,]/g, "")))
      .filter(v => Number.isFinite(v) && v > 10000 && !isCompactDateNumber(v));
  }

  function extractAmountNearKeywords(text, keywords) {
    const normalized = normalizeOcrText(text);
    const lines = normalized.split(/\n+/).map(x => x.trim()).filter(Boolean);
    for (let i = 0; i < lines.length; i++) {
      if (keywords.test(lines[i])) {
        const area = lines.slice(i, Math.min(i + 4, lines.length)).join(" ");
        const found = numberCandidates(area).sort((a, b) => b - a)[0];
        if (found) return found;
      }
    }
    return null;
  }

  function extractSbiAmount(text) {
    return extractAmountNearKeywords(text, /評価額|資産評価額|時価評価額/) || numberCandidates(text).sort((a, b) => b - a)[0] || null;
  }

  function extractSaisonBaseDate(text) {
    const commonDate = extractCommonBaseDate(text);
    if (commonDate) return commonDate;
    const normalized = normalizeOcrText(text).replace(/\s+/g, " ");
    let m = normalized.match(/(?:基準日|評価基準日|基準年月日|年月日|基準価額適用日|適用日|現在)[^0-9]{0,20}(20\d{2})\s*[\/\-.年]\s*(\d{1,2})\s*[\/\-.月]\s*(\d{1,2})\s*(?:日)?/);
    if (m) return toIsoDate(m[1], m[2], m[3]);
    m = normalized.match(/(?:基準日|評価基準日|基準年月日|年月日|基準価額適用日|適用日|現在)[^0-9]{0,20}(20\d{2})\s+(\d{1,2})\s+(\d{1,2})/);
    if (m) return toIsoDate(m[1], m[2], m[3]);
    m = normalized.match(/(20\d{2})\s+(\d{1,2})\s+(\d{1,2})\s*(?:日)?\s*(?:現在|時点|基準)/);
    if (m) return toIsoDate(m[1], m[2], m[3]);
    return null;
  }

  function extractSaisonAmount(text) {
    return extractAmountNearKeywords(text, /評価額|評価金額|評価額合計|資産評価額|資産合計|合計評価額|時価評価額|お預り資産|お預かり資産/) || null;
  }

  function extractSaisonNumericAmount(text) {
    const normalized = normalizeOcrText(text);
    const numericLines = normalized.split(/\n+/).map(line => line.trim()).filter(line => /\d/.test(line));
    if (numericLines.length !== 1) return null;
    const line = numericLines[0];
    if (!/^[\d, \t　]+$/.test(line)) return null;
    const digits = line.replace(/[, \t　]/g, "");
    return /^\d{5,}$/.test(digits) ? parseAmountInput(digits) : null;
  }

  function selectSaisonNumericAmount(texts) {
    const amounts = [...new Set((texts || []).map(extractSaisonNumericAmount).filter(Number.isFinite))];
    if (!amounts.length) return null;
    if (amounts.length === 1) return amounts[0];
    const digitStrings = amounts.map(amount => String(Math.trunc(Math.abs(amount))));
    const longestLength = Math.max(...digitStrings.map(value => value.length));
    const longest = digitStrings.filter(value => value.length === longestLength);
    if (longest.length !== 1) return null;
    return digitStrings.every(value => value === longest[0] || longest[0].endsWith(value)) ? Number(longest[0]) : null;
  }

  function inferSaisonBaseDate(text, now = new Date()) {
    const normalized = normalizeOcrText(text).replace(/\s+/g, "");
    const full = normalized.match(/(20\d{2})[\/\-.](\d{1,2})[\/\-.](\d{1,2})/);
    if (full) return {baseDate: toIsoDate(full[1], full[2], full[3]), yearInferred: false};
    const short = normalized.match(/(?:^|\D)(\d{1,2})[\/\-.](\d{1,2})(?:\D|$)/) || normalized.match(/^(\d{2})(\d{2})$/);
    if (!short || !(now instanceof Date) || !Number.isFinite(now.getTime())) return {baseDate: null, yearInferred: false};
    let year = now.getFullYear();
    let baseDate = toIsoDate(year, short[1], short[2]);
    if (!baseDate) return {baseDate: null, yearInferred: false};
    const candidate = new Date(year, Number(short[1]) - 1, Number(short[2]));
    const today = new Date(year, now.getMonth(), now.getDate());
    if (candidate > today) {
      year--;
      baseDate = toIsoDate(year, short[1], short[2]);
    }
    return {baseDate, yearInferred: true};
  }

  function saisonFieldRegions(width, height) {
    const cardHeight = Math.min(height, Math.max(150, width * 0.27));
    const cardTop = height - cardHeight;
    const region = (x, y, w, h) => ({
      x: Math.round(width * x),
      y: Math.round(cardTop + cardHeight * y),
      width: Math.round(width * w),
      height: Math.round(cardHeight * h)
    });
    return {
      card: {x: 0, y: Math.round(cardTop), width, height: Math.round(cardHeight)},
      amount: region(0.04, 0.36, 0.30, 0.30),
      baseDate: region(0.70, 0.08, 0.28, 0.30)
    };
  }

  function normalizedRegionToPixels(region, width, height) {
    const values = [region?.x, region?.y, region?.width, region?.height, width, height].map(Number);
    if (values.some(value => !Number.isFinite(value)) || width <= 0 || height <= 0 || region.x < 0 || region.y < 0 || region.width <= 0 || region.height <= 0 || region.x + region.width > 1 || region.y + region.height > 1) throw new OcrError("ENGINE");
    const x = Math.max(0, Math.min(width - 1, Math.round(region.x * width)));
    const y = Math.max(0, Math.min(height - 1, Math.round(region.y * height)));
    const right = Math.max(x + 1, Math.min(width, Math.round((region.x + region.width) * width)));
    const bottom = Math.max(y + 1, Math.min(height, Math.round((region.y + region.height) * height)));
    return {x, y, width: right - x, height: bottom - y};
  }

  function scaledCanvasForRegion(image, sourceRegion) {
    let scale = Math.min(4, Math.max(2, 1600 / sourceRegion.width));
    scale = Math.min(scale, MAX_CANVAS_EDGE / sourceRegion.width, MAX_CANVAS_EDGE / sourceRegion.height);
    scale = Math.min(scale, Math.sqrt(MAX_CANVAS_PIXELS / (sourceRegion.width * sourceRegion.height)));
    const width = Math.max(1, Math.floor(sourceRegion.width * scale));
    const height = Math.max(1, Math.floor(sourceRegion.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) {
      canvas.width = 0;
      canvas.height = 0;
      throw new OcrError("ENGINE");
    }
    context.imageSmoothingEnabled = false;
    const padding = Math.max(4, Math.min(24, Math.floor(width * 0.05), Math.floor(height * 0.2)));
    context.fillStyle = "#fff";
    context.fillRect(0, 0, width, height);
    context.drawImage(image, sourceRegion.x, sourceRegion.y, sourceRegion.width, sourceRegion.height, padding, padding, width - padding * 2, height - padding * 2);
    return canvas;
  }

  function loadImageElement(source) {
    if (source && Number(source.naturalWidth || source.width) > 0 && Number(source.naturalHeight || source.height) > 0) return Promise.resolve({image: source, owned: false});
    return new Promise((resolve, reject) => {
      const image = new window.Image();
      image.onload = () => resolve({image, owned: true});
      image.onerror = () => reject(new OcrError("ENGINE"));
      image.src = source;
    });
  }

  async function prepareSaisonFieldCanvases(source, normalizedRegions = null) {
    const loaded = await loadImageElement(source);
    const image = loaded.image;
    const width = Number(image.naturalWidth || image.width);
    const height = Number(image.naturalHeight || image.height);
    if (!width || !height) throw new OcrError("ENGINE");
    const regions = normalizedRegions ? {
      amount: normalizedRegionToPixels(normalizedRegions.amount, width, height),
      baseDate: normalizedRegionToPixels(normalizedRegions.baseDate, width, height)
    } : saisonFieldRegions(width, height);
    let amountCanvas = null, dateCanvas = null;
    try {
      amountCanvas = scaledCanvasForRegion(image, regions.amount);
      dateCanvas = scaledCanvasForRegion(image, regions.baseDate);
      return {
        amountCanvas,
        dateCanvas,
        release() {
          amountCanvas.width = amountCanvas.height = 0;
          dateCanvas.width = dateCanvas.height = 0;
          if (loaded.owned) image.src = "";
        }
      };
    } catch (error) {
      if (amountCanvas) amountCanvas.width = amountCanvas.height = 0;
      if (dateCanvas) dateCanvas.width = dateCanvas.height = 0;
      if (loaded.owned) image.src = "";
      throw error;
    }
  }

  const ocrExtractors = {
    sbi_ideco: {baseDate: extractCommonBaseDate, amount: extractSbiAmount},
    saison_nisa: {baseDate: extractSaisonBaseDate, amount: extractSaisonAmount}
  };

  class OcrError extends Error {
    constructor(code) {
      const safeCode = PUBLIC_ERROR_CODES.has(code) ? code : "UNKNOWN";
      super(safeCode);
      this.name = "AssetVisionOcrError";
      this.code = safeCode;
    }
  }

  function publicErrorCode(error, fallback = "UNKNOWN") {
    if (PUBLIC_ERROR_CODES.has(error?.code)) return error.code;
    if (error?.message === "OCR_TIMEOUT" || error?.message === "TIMEOUT") return "TIMEOUT";
    return PUBLIC_ERROR_CODES.has(fallback) ? fallback : "UNKNOWN";
  }

  function classifyWorkerFailure(error, failureStage = "WORKER_INIT") {
    const errorName = String(error?.name || "").toLowerCase();
    const details = [error?.name, error?.code, error?.message, typeof error === "string" ? error : ""]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    if (errorName === "securityerror" || /content security policy|violates? .*policy|worker-src|blocked by csp/.test(details)) return "WORKER_SECURITY";
    if (/networkerror|failed to fetch|importscripts|loading .*worker|refused to (?:load|execute)|err_blocked_by_client|404|mime|not found/.test(details)) return "WORKER_LOAD";
    if (/out of memory|cannot enlarge memory|allocation failed|memory access|rangeerror/.test(details)) return "WORKER_MEMORY";
    if (/webassembly|\bwasm\b|compileerror|linkerror|instantiate/.test(details)) return "WORKER_WASM";
    return publicErrorCode({code: failureStage}, "WORKER_INIT");
  }

  function startTrackedWorker(languages, options) {
    const NativeWorker = window.Worker;
    let spawnedWorker = null;
    let terminated = false;
    let TrackingWorker = null;
    if (typeof NativeWorker === "function") {
      TrackingWorker = function(...args) {
        spawnedWorker = Reflect.construct(NativeWorker, args);
        return spawnedWorker;
      };
      try {
        Object.setPrototypeOf(TrackingWorker, NativeWorker);
        TrackingWorker.prototype = NativeWorker.prototype;
        window.Worker = TrackingWorker;
      } catch {
        TrackingWorker = null;
      }
    }
    let promise;
    try {
      promise = Promise.resolve(window.Tesseract.createWorker(languages, 1, options));
    } catch (error) {
      promise = Promise.reject(error);
    } finally {
      if (TrackingWorker && window.Worker === TrackingWorker) window.Worker = NativeWorker;
    }
    return {
      promise,
      hasWorker: () => Boolean(spawnedWorker),
      stop: () => {
        if (!spawnedWorker) return false;
        if (!terminated) {
          try { spawnedWorker.terminate(); terminated = true; } catch { return false; }
        }
        return terminated;
      }
    };
  }

  async function createWorkerWithRetry(languages, paths, {reportFailure = () => {}, reportAttempt = () => {}} = {}) {
    let lastError = new OcrError("WORKER_INIT");
    for (let attempt = 0; attempt < 2; attempt++) {
      let failureStage = "WORKER_INIT";
      let handlerFailureCode = null;
      let rejectHandlerFailure;
      const handlerFailure = new Promise((_, reject) => { rejectHandlerFailure = reject; });
      let control = null;
      try {
        control = startTrackedWorker(languages, {
          ...paths,
          cacheMethod: "none",
          workerBlobURL: false,
          gzip: false,
          legacyCore: false,
          legacyLang: false,
          errorHandler: error => {
            handlerFailureCode = classifyWorkerFailure(error, failureStage);
            reportFailure(handlerFailureCode);
            if (control?.stop()) rejectHandlerFailure(new OcrError(handlerFailureCode));
          },
          logger: progress => {
            if (progress?.status === "loading tesseract core" || progress?.status === "initializing tesseract") failureStage = "CORE";
            else if (progress?.status === "loading language traineddata") failureStage = "LANGUAGE";
            else if (progress?.status === "initializing api") failureStage = "WORKER_INIT";
          }
        });
        reportAttempt(control);
        return await Promise.race([control.promise, handlerFailure]);
      } catch (error) {
        lastError = new OcrError(handlerFailureCode || classifyWorkerFailure(error, failureStage));
        reportFailure(lastError.code);
        const safeToRetry = !control?.hasWorker() || control.stop();
        if (attempt > 0 || !safeToRetry || !RETRYABLE_WORKER_CODES.has(lastError.code)) throw lastError;
      }
    }
    throw lastError;
  }

  function resolveLocalAssetUrls(baseURI = document.baseURI, currentOrigin = location.origin) {
    const workerPath = new URL("./js/ocr-worker-bootstrap.js", baseURI);
    const corePath = new URL("./vendor/tesseract/core/", baseURI);
    const langUrl = new URL("./vendor/tesseract/lang", baseURI);
    for (const url of [workerPath, corePath, langUrl]) {
      if (url.origin !== currentOrigin) throw new OcrError("ENGINE");
    }
    if (currentOrigin === "null") throw new OcrError("ENGINE");
    return {
      workerPath: workerPath.href,
      corePath: corePath.href,
      langPath: langUrl.href.replace(/\/$/, "")
    };
  }

  function normalizeLanguages(mode = "jpn") {
    if (!ALLOWED_LANGUAGE_MODES.has(mode)) throw new OcrError("LANGUAGE");
    return mode === "jpn+eng" ? ["jpn", "eng"] : "jpn";
  }

  async function terminateWorker(worker = activeWorker) {
    if (!worker) return;
    if (activeWorker === worker) activeWorker = null;
    try { await worker.terminate(); } catch {}
  }

  function cancelActiveOcr() {
    executionVersion++;
    const worker = activeWorker;
    activeWorker = null;
    return terminateWorker(worker);
  }

  function timeoutAfter(ms) {
    let timer;
    const promise = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("OCR_TIMEOUT")), ms);
    });
    return {promise, clear: () => clearTimeout(timer)};
  }

  function runCommonOcr(image, {profile = {ocrProfile: "sbi_ideco"}, languageMode = "jpn", timeoutMs = OCR_TIMEOUT_MS, regions = null} = {}) {
    const requestVersion = ++executionVersion;
    let delayedWorkerCleanup = Promise.resolve();
    let stoppedPendingWorker = false;
    const previousWorker = activeWorker;
    activeWorker = null;
    if (previousWorker) void terminateWorker(previousWorker);

    const task = serialExecution.then(async () => {
      if (requestVersion !== executionVersion) return {status: "stale", baseDate: null, amount: null};
      if (!image) throw new OcrError("ENGINE");
      if (!window.Tesseract || typeof window.Tesseract.createWorker !== "function") throw new OcrError("ENGINE");
      const paths = resolveLocalAssetUrls();
      const languages = normalizeLanguages(languageMode);
      const timeout = timeoutAfter(timeoutMs);
      let worker = null;
      let saisonCanvases = null;
      let executionFinished = false;
      let reportedWorkerFailure = null;
      let currentWorkerAttempt = null;
      const workerPromise = Promise.resolve().then(() => createWorkerWithRetry(languages, paths, {
        reportFailure: code => { reportedWorkerFailure = code; },
        reportAttempt: control => { currentWorkerAttempt = control; }
      }));
      delayedWorkerCleanup = workerPromise.then(async created => {
        if (executionFinished || requestVersion !== executionVersion) await terminateWorker(created);
      }, () => {});
      try {
        try {
          worker = await Promise.race([workerPromise, timeout.promise]);
        } catch (error) {
          if (error?.message === "OCR_TIMEOUT" || error?.message === "TIMEOUT") {
            stoppedPendingWorker = Boolean(currentWorkerAttempt?.stop());
            if (reportedWorkerFailure) throw new OcrError(reportedWorkerFailure);
          }
          throw error;
        }
        if (requestVersion !== executionVersion) return {status: "stale", baseDate: null, amount: null};
        activeWorker = worker;
        if (profile.ocrProfile === "saison_nisa") {
          let canvasPromise = null;
          try {
            canvasPromise = prepareSaisonFieldCanvases(image, regions);
            saisonCanvases = await Promise.race([canvasPromise, timeout.promise]);
            if (requestVersion !== executionVersion) return {status: "stale", baseDate: null, amount: null};
            if (typeof worker.setParameters === "function") await Promise.race([worker.setParameters({
              tessedit_char_whitelist: SAISON_AMOUNT_WHITELIST,
              tessedit_pageseg_mode: "7"
            }), timeout.promise]);
            const amountTexts = [];
            const amountResult = await Promise.race([worker.recognize(saisonCanvases.amountCanvas), timeout.promise]);
            if (requestVersion !== executionVersion) return {status: "stale", baseDate: null, amount: null};
            amountTexts.push(amountResult?.data?.text || "");
            const firstAmount = extractSaisonNumericAmount(amountTexts[0]);
            if (firstAmount === null || String(Math.trunc(Math.abs(firstAmount))).length <= 6) {
              if (typeof worker.setParameters === "function") await Promise.race([worker.setParameters({
                tessedit_char_whitelist: SAISON_AMOUNT_WHITELIST,
                tessedit_pageseg_mode: "13"
              }), timeout.promise]);
              const fallbackAmountResult = await Promise.race([worker.recognize(saisonCanvases.amountCanvas), timeout.promise]);
              if (requestVersion !== executionVersion) return {status: "stale", baseDate: null, amount: null};
              amountTexts.push(fallbackAmountResult?.data?.text || "");
              if (typeof worker.setParameters === "function") await Promise.race([worker.setParameters({
                tessedit_char_whitelist: SAISON_AMOUNT_WHITELIST,
                tessedit_pageseg_mode: "7"
              }), timeout.promise]);
            }
            if (typeof worker.setParameters === "function") await Promise.race([worker.setParameters({
              tessedit_char_whitelist: SAISON_DATE_WHITELIST,
              tessedit_pageseg_mode: "7"
            }), timeout.promise]);
            const dateResult = await Promise.race([worker.recognize(saisonCanvases.dateCanvas), timeout.promise]);
            if (requestVersion !== executionVersion) return {status: "stale", baseDate: null, amount: null};
            const amount = selectSaisonNumericAmount(amountTexts);
            const date = inferSaisonBaseDate(dateResult?.data?.text || "");
            return {
              status: date.baseDate !== null || amount !== null ? "candidate" : "no_candidate",
              baseDate: date.baseDate,
              amount,
              baseDateYearInferred: date.yearInferred
            };
          } catch (error) {
            if (!saisonCanvases && canvasPromise) canvasPromise.then(canvases => canvases.release(), () => {});
            throw new OcrError(publicErrorCode(error, "RECOGNIZE"));
          }
        }
        const recognition = Promise.resolve().then(() => worker.recognize(image));
        recognition.catch(() => {});
        let recognitionResult;
        try {
          recognitionResult = await Promise.race([recognition, timeout.promise]);
        } catch (error) {
          throw new OcrError(publicErrorCode(error, "RECOGNIZE"));
        }
        if (requestVersion !== executionVersion) return {status: "stale", baseDate: null, amount: null};
        let extractedText = String(recognitionResult?.data?.text || "");
        recognitionResult = null;
        const candidates = extractOcrValues(extractedText, profile);
        extractedText = "";
        return {
          status: candidates.baseDate !== null || candidates.amount !== null ? "candidate" : "no_candidate",
          baseDate: candidates.baseDate,
          amount: candidates.amount
        };
      } finally {
        executionFinished = true;
        timeout.clear();
        saisonCanvases?.release();
        await terminateWorker(worker);
      }
    }).catch(error => { throw new OcrError(publicErrorCode(error)); });
    serialExecution = task.catch(() => {}).then(() => stoppedPendingWorker ? undefined : delayedWorkerCleanup.catch(() => {}));
    return task;
  }

  function extractOcrValues(text, profile) {
    const ex = ocrExtractors[profile.ocrProfile] || ocrExtractors.sbi_ideco;
    return {baseDate: ex.baseDate(text), amount: ex.amount(text)};
  }

  return {
    parseAmountInput,
    normalizeOcrText,
    toIsoDate,
    extractCommonBaseDate,
    extractSaisonBaseDate,
    numberCandidates,
    extractAmountNearKeywords,
    extractSbiAmount,
    extractSaisonAmount,
    extractSaisonNumericAmount,
    selectSaisonNumericAmount,
    inferSaisonBaseDate,
    saisonFieldRegions,
    normalizedRegionToPixels,
    prepareSaisonFieldCanvases,
    ocrExtractors,
    resolveLocalAssetUrls,
    normalizeLanguages,
    publicErrorCode,
    classifyWorkerFailure,
    cancelActiveOcr,
    runCommonOcr,
    extractOcrValues,
    OCR_TIMEOUT_MS,
    MAX_CANVAS_PIXELS,
    MAX_CANVAS_EDGE
  };
})();
