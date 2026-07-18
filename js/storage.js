// Asset Vision localStorage persistence utilities
//
// This file intentionally exposes storage helper functions through a single
// namespace to avoid changing the existing global function behavior during the
// incremental app.js refactoring for Issue #2.
window.AssetVisionStorage = (() => {
  const DB = window.ASSET_LIFELOG_DB;
  const fixture = window.ASSET_VISION_E2_FIXTURE;
  if (fixture) {
    fixture.isSynthetic = true;
    fixture.accountDaily = (fixture.accountDaily || []).map(row => ({ ...row, isSynthetic: true }));
    fixture.holdingsDaily = (fixture.holdingsDaily || []).map(row => ({ ...row, isSynthetic: true }));
  }
  const SYNTHETIC_STORAGE_KEY = "assetVision.e2Fixture.accountDaily.v1";
  const E2_ISOLATED_MODE = true;

  function isSyntheticMode() {
    return E2_ISOLATED_MODE;
  }

  function storageKey() {
    return SYNTHETIC_STORAGE_KEY;
  }

  function observationState(row) {
    return ["observed", "unobserved", "legacy_unknown"].includes(row?.observationState)
      ? row.observationState
      : "legacy_unknown";
  }

  function isRealIsoDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value || "")) return false;
    const [year, month, day] = value.split("-").map(Number);
    if (year < 1 || month < 1 || month > 12 || day < 1) return false;
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    return day <= days[month - 1];
  }

  function isReferenceTotalEligible(row) {
    return observationState(row) === "observed" &&
      isRealIsoDate(row?.date) && row?.currency === "JPY" && Number.isFinite(row?.asset);
  }

  function markObservedAfterExplicitReview(row, review = {}) {
    const confirmedAsset = Number.isFinite(review.asset) ? review.asset : review.amount;
    const confirmations = [review.evidenceConfirmed, review.accountConfirmed, review.dateConfirmed, review.currencyConfirmed, review.amountConfirmed];
    const complete = confirmations.every(value => value === true) &&
      review.currency === "JPY" && isRealIsoDate(review.date) && Number.isFinite(confirmedAsset);
    if (!complete) return { ...row, observationState: observationState(row) };
    return {
      ...row,
      date: review.date,
      currency: review.currency,
      asset: confirmedAsset,
      amount: confirmedAsset,
      observationState: "observed",
      confirmedAt: review.confirmedAt || new Date().toISOString(),
      confirmationMethod: "explicit_evidence_review"
    };
  }

  function loadSavedRows() {
    try {
      const rows = JSON.parse(localStorage.getItem(storageKey()) || "[]");
      return isSyntheticMode() ? rows.filter(row => row?.isSynthetic === true) : rows;
    } catch {
      return [];
    }
  }

  function persistSavedRows() {
    const custom = DB.accountDaily.filter(r =>
      (r.source_type === "screenshot_ocr" || r.source === "screenshot_ocr") &&
      (!isSyntheticMode() || r.isSynthetic === true)
    );
    const key = storageKey(), previous = localStorage.getItem(key);
    try {
      localStorage.setItem(key, JSON.stringify(custom));
    } catch (error) {
      try {
        if (previous == null) localStorage.removeItem(key);
        else localStorage.setItem(key, previous);
      } catch (rollbackError) {
        error.rollbackError = rollbackError;
      }
      throw error;
    }
    return previous;
  }

  function mergeSavedRows() {
    const merged = new Map((fixture?.accountDaily || []).filter(row => row.isSynthetic === true).map(row => [`${row.date}|${row.channelId}`, row]));
    for (const saved of loadSavedRows()) merged.set(`${saved.date}|${saved.channelId}`, { ...saved, observationState: observationState(saved) });
    DB.accountDaily.splice(0, DB.accountDaily.length, ...[...merged.values()].sort((a, b) => a.date.localeCompare(b.date)));
  }

  function viewModelRows() {
    const merged = new Map((fixture?.accountDaily || []).filter(row => row.isSynthetic === true).map(row => [`${row.date}|${row.channelId}`, row]));
    DB.accountDaily.filter(row => row.isSynthetic === true).forEach(row => merged.set(`${row.date}|${row.channelId}`, row));
    const rows = [...merged.values()]
      .map(row => Object.freeze({ ...row, observationState: observationState(row) }))
      .sort((a, b) => a.date.localeCompare(b.date));
    return Object.freeze(rows);
  }

  function rowsForChannel(channelId) {
    return Object.freeze(viewModelRows().filter(row => row.channelId === channelId));
  }

  function channelView(channelId) {
    const rows = rowsForChannel(channelId);
    const eligibleRows = Object.freeze(rows.filter(isReferenceTotalEligible));
    const latest = eligibleRows.at(-1) || null, previous = eligibleRows.at(-2) || null;
    return Object.freeze({ channelId, rows, eligibleRows, latest, previous, latestChange: latest && previous ? latest.asset - previous.asset : null });
  }

  return {
    loadSavedRows,
    persistSavedRows,
    mergeSavedRows,
    observationState,
    isRealIsoDate,
    isReferenceTotalEligible,
    markObservedAfterExplicitReview,
    isSyntheticMode,
    storageKey,
    viewModelRows,
    rowsForChannel,
    channelView
  };
})();
