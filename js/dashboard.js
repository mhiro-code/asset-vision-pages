// Asset Vision dashboard and table rendering utilities
//
// Dashboard-specific rendering is exposed through a browser-global namespace to
// keep app.js focused on orchestration without introducing module syntax.
window.AssetVisionDashboard = (() => {
  const { yen, pct, dstr } = window.AssetVisionCommon;
  const { rangeRows } = window.AssetVisionChart;
  const DB = window.ASSET_LIFELOG_DB;
  const fixture = window.ASSET_VISION_E2_FIXTURE || { accountDaily: [], holdingsDaily: [] };
  const { isReferenceTotalEligible, observationState, viewModelRows, rowsForChannel, channelView } = window.AssetVisionStorage;

  const change = (a, b) => (a == null || b == null) ? null : a - b;

  function mainPurposeLabel(c, purpose) {
    const p = purpose(c.mainPurpose);
    return p ? `${p.icon} ${p.label}` : "-";
  }

  function latestEligible(channelId) {
    return channelView(channelId).rows.filter(isReferenceTotalEligible).at(-1) || null;
  }

  function totalLatest(channels) {
    const values = channels().map(c => latestEligible(c.id)).filter(Boolean);
    return values.length ? values.reduce((sum, r) => sum + r.asset, 0) : null;
  }

  function totalPrev(channels, prev) {
    let total = 0, has = false;
    for (const c of channels()) {
      const r = prev(c.id);
      if (r) {
        total += r.asset;
        has = true;
      }
    }
    return has ? total : null;
  }

  function monthStartTotal(channels, latest, rows) {
    const all = channels().map(c => latest(c.id)).filter(Boolean);
    if (!all.length) return null;
    const lastDate = all.map(r => r.date).sort().at(-1);
    const ym = lastDate.slice(0, 7);
    let total = 0, has = false;
    for (const c of channels()) {
      const rs = rows(c.id).filter(r => r.date.slice(0, 7) === ym);
      if (rs.length) {
        total += rs[0].asset;
        has = true;
      }
    }
    return has ? total : null;
  }

  function renderSummary({ channels }) {
    const t = totalLatest(channels);
    const channelRows = channels().map(c => ({ channel: c, row: latestEligible(c.id) }));
    const latestRows = channelRows.map(x => x.row).filter(Boolean);
    const dates = [...new Set(latestRows.map(r => r.date))];
    const sameDateComplete = latestRows.length === channels().length && dates.length === 1;
    const breakdown = channelRows.map(({channel,row}) => `<li>${channel.name}：${row ? `${yen(row.asset)}${row.asset===0?'（観測済み0）':''}（${dstr(row.date)}）` : '未観測・合計対象外'}</li>`).join("");
    document.getElementById("summary").innerHTML = `
<article class="card factBanner"><h2>口座ごとの最新確認値・参考値</h2><div class="big">${yen(t)}</div><p><b>${sameDateComplete ? "3口座が同じ基準日にそろった確認値です。" : "同じ日の総資産ではありません。"}</b> ${dates.length?`${dates.map(dstr).join("・")}の観測を使用しています。`:"算入できる確認済み観測がありません。"}</p><ul class="summaryList">${breakdown}</ul></article>
<article class="card"><h2>同一基準日の合計</h2><div class="big">${sameDateComplete ? yen(t) : "算出不可"}</div><div class="small">${sameDateComplete ? "確認済みJPYのみ。" : "3口座が同じ基準日にそろっていません。"}</div></article>
<article class="card"><h2>合計から除外</h2><div class="big unobserved">未観測EUR</div><div class="small">0円にせず除外。確認メタデータのない旧行（legacy_unknown）も除外します。</div></article>
<article class="card"><h2>確認日時</h2><div class="big">7月18日 10:00</div><div class="small">JST。各評価基準日とは異なります。</div></article>`;
  }

  function renderChannelTable({ channels, purpose, lastMemoForChannel }) {
    const total = totalLatest(channels);
    const trs = channels().map(c => {
      const rs = channelView(c.id).rows, r = rs.filter(isReferenceTotalEligible).at(-1), pr = rs.filter(isReferenceTotalEligible).at(-2), memo = lastMemoForChannel(c.id);
      const diff = r && pr ? r.asset - pr.asset : null;
      const share = total && r ? r.asset / total : null;
      const points = rs.filter(isReferenceTotalEligible).length;
      return `<tr><td><button class="nameBtn" onclick="openChannelDetail('${c.id}')">${c.name}</button></td><td>${r ? dstr(r.date) : "未観測"}</td><td>${r ? yen(r.asset) : "合計対象外"}${r?.asset===0?' <span class="observedZero">（観測済み0）</span>':''}</td><td>${points}点${points<2?'・線なし':''}</td><td>${r ? yen(r.profit) : "-"}</td><td>${share == null ? "-" : (share * 100).toFixed(1) + "%"}</td></tr>`;
    }).join("");
    const holdings = fixture.holdingsDaily.map(h => `<tr><td>${h.name}</td><td>${h.nativeAmount==null?`未観測 ${h.currency}`:`${h.nativeAmount.toLocaleString("ja-JP",{minimumFractionDigits:h.currency==="USD"?2:0})} ${h.currency}`}</td><td>${h.jpyAmount==null?"算出不可":yen(h.jpyAmount)}</td><td>${h.fxRate==null?"当日レートなし":`${h.fxRate.toFixed(2)} JPY/${h.currency}<br>${h.fxDate}`}</td><td class="${h.includeInAccountTotal?'':'unobserved'}">${h.includeInAccountTotal?(h.jpyAmount===0?'観測済み0・含む':'合計に含む'):'未観測・合計から除外'}</td></tr>`).join("");
    document.getElementById("channelTable").innerHTML = `<table><caption>確認日時 2026年7月18日10:00 JST。評価基準日は口座ごとに異なります。</caption><thead><tr><th>資産グループ</th><th>評価基準日</th><th>評価額</th><th>観測点</th><th>損益</th><th>参考比率</th></tr></thead><tbody>${trs}</tbody></table><h3>楽天証券の通貨別内訳</h3><div class="tableWrap"><table class="currencyTable"><caption>原通貨、円換算、FXレートと基準日、合計への算入</caption><thead><tr><th>内訳</th><th>原通貨</th><th>円換算</th><th>FXレート／基準日</th><th>状態</th></tr></thead><tbody>${holdings}</tbody></table></div>`;
  }

  function renderDataTable({ selectedChannel, selectedRange, rows }) {
    const rsFull = channelView(selectedChannel).rows;
    const rs = rangeRows(rsFull, selectedRange).slice().reverse().slice(0, 50);
    document.getElementById("dataTable").innerHTML = `<table><thead><tr><th>評価基準日</th><th>評価額</th><th>観測状態</th><th>元本/拠出金</th><th>損益</th><th>前回比</th></tr></thead><tbody>${rs.map(r => {
      const idx = rsFull.findIndex(x => x.date === r.date);
      const eligible = isReferenceTotalEligible(r);
      const pr = eligible && idx > 0 ? rsFull.slice(0, idx).filter(isReferenceTotalEligible).at(-1) || null : null;
      const diff = pr ? r.asset - pr.asset : null;
      const state = observationState(r);
      const stateLabel = eligible ? (r.asset===0?"観測済み0":"観測済み") : state==="unobserved"?"未観測・合計/グラフ除外":"確認状態不明・合計/グラフ除外";
      return `<tr><td>${dstr(r.date)}</td><td>${yen(r.asset)}</td><td>${stateLabel}</td><td>${yen(r.principal)}</td><td>${yen(r.profit)}</td><td class="${diff >= 0 ? "good" : "bad"}">${diff == null ? "-" : yen(diff)}</td></tr>`;
    }).join("")}</tbody></table>`;
  }

  return {
    renderSummary,
    renderChannelTable,
    renderDataTable,
    viewModelRows,
    rowsForChannel,
    channelView
  };
})();
