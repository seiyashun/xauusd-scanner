const SYMBOL = "XAUTUSDT";
const FAPI_BASE = "https://fapi.binance.com";
const TIMEFRAMES = ["30m", "1h", "4h"];
const TF_LABELS = { "30m": "M30", "1h": "H1", "4h": "H4" };
const PRICE_MOVE_THRESH = { "30m": 0.35, "1h": 0.55, "4h": 0.95 }; // % biến động 3 nến

let activeTf = "30m";
let cache = {};
let livePrice = null;

// --- API FETCH (BINANCE FUTURES PUBLIC DATA) ---
async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} (${url.split("?")[0]})`);
  return res.json();
}

async function fetchJsonSafe(url, fallback = []) {
  try {
    return await fetchJson(url);
  } catch (err) {
    console.warn(`Bỏ qua dữ liệu phụ (${url.split("?")[0]}):`, err.message);
    return fallback;
  }
}

function calcEMA(values, period = 20) {
  if (!values.length) return [];
  const k = 2 / (period + 1);
  const ema = [values[0]];
  for (let i = 1; i < values.length; i++) {
    ema.push(values[i] * k + ema[i - 1] * (1 - k));
  }
  return ema;
}

function alignByTimestamp(sourceArr, targetTs) {
  if (!Array.isArray(sourceArr) || !sourceArr.length) return null;
  const target = Number(targetTs);
  let best = sourceArr[sourceArr.length - 1];
  let minDiff = Infinity;
  for (const item of sourceArr) {
    const diff = Math.abs(Number(item.timestamp) - target);
    if (diff < minDiff) {
      minDiff = diff;
      best = item;
    }
  }
  return best;
}

async function fetchOrderFlow(period, limit = 24) {
  const [klines, oiHist, liveOiData, taker, topPos, retailAcc] = await Promise.all([
    fetchJson(`${FAPI_BASE}/fapi/v1/klines?symbol=${SYMBOL}&interval=${period}&limit=${limit + 10}`),
    fetchJsonSafe(`${FAPI_BASE}/futures/data/openInterestHist?symbol=${SYMBOL}&period=${period}&limit=${limit}`, []),
    fetchJsonSafe(`${FAPI_BASE}/fapi/v1/openInterest?symbol=${SYMBOL}`, null),
    fetchJsonSafe(`${FAPI_BASE}/futures/data/takerlongshortRatio?symbol=${SYMBOL}&period=${period}&limit=${limit}`, []),
    fetchJson(`${FAPI_BASE}/futures/data/topLongShortPositionRatio?symbol=${SYMBOL}&period=${period}&limit=${limit}`),
    fetchJson(`${FAPI_BASE}/futures/data/globalLongShortAccountRatio?symbol=${SYMBOL}&period=${period}&limit=${limit}`)
  ]);

  if (!Array.isArray(klines) || !klines.length) {
    throw new Error(`Không có dữ liệu nến cho khung ${period}`);
  }

  // 1. Tính EMA20 trên toàn bộ 34 nến
  const closes = klines.map(k => parseFloat(k[4]));
  const ema20Arr = calcEMA(closes, 20);

  // 2. Lấy 24 nến gần nhất (bao gồm cả nến đang chạy ở cuối mảng)
  const startIdx = Math.max(0, klines.length - limit);
  const recentKlines = klines.slice(startIdx);
  const recentEma = ema20Arr.slice(startIdx);
  const now = Date.now();

  const series = recentKlines.map((k, i) => {
    const ts = Number(k[0]);
    const closeTime = Number(k[6]);
    const isLive = now <= closeTime;

    // Ưu tiên takerlongshortRatio nếu nến đã đóng; nếu nến đang chạy thì tính trực tiếp từ k[5] & k[9]
    const takerItem = taker.find(t => Number(t.timestamp) === ts);
    let buyVol, sellVol, takerRatio;

    if (takerItem) {
      buyVol = parseFloat(takerItem.buyVol);
      sellVol = parseFloat(takerItem.sellVol);
      takerRatio = parseFloat(takerItem.buySellRatio);
    } else {
      const totalVol = parseFloat(k[5]);
      buyVol = parseFloat(k[9]);
      sellVol = Math.max(0, totalVol - buyVol);
      takerRatio = sellVol > 0 ? buyVol / sellVol : (buyVol > 0 ? 2.0 : 1.0);
    }

    const totalVol = buyVol + sellVol;
    const buyPct = totalVol > 0 ? (buyVol / totalVol) * 100 : 50;

    const topItem = alignByTimestamp(topPos, ts);
    const retailItem = alignByTimestamp(retailAcc, ts);

    // Lấy OI: ưu tiên lịch sử khớp giờ -> OI live (nếu là nến đang chạy) -> gần nhất
    const oiExact = oiHist.find(o => Number(o.timestamp) === ts);
    let oi = 0;
    if (oiExact) {
      oi = parseFloat(oiExact.sumOpenInterest);
    } else if (isLive && liveOiData && liveOiData.openInterest) {
      oi = parseFloat(liveOiData.openInterest);
    } else {
      const oiFallback = alignByTimestamp(oiHist, ts);
      oi = oiFallback ? parseFloat(oiFallback.sumOpenInterest) : 0;
    }

    return {
      timestamp: ts,
      isLive,
      takerRatio,
      buyPct,
      sellPct: 100 - buyPct,
      topLongPct: topItem ? parseFloat(topItem.longAccount) * 100 : 50,
      retailLongPct: retailItem ? parseFloat(retailItem.longAccount) * 100 : 50,
      oi,
      price: parseFloat(k[4]),
      ema20: recentEma[i]
    };
  });

  // 3. Tính Delta & chấm điểm
  const rows = series.map((cur, idx) => {
    const winStart = Math.max(0, idx - 19);
    const windowSlice = series.slice(winStart, idx + 1);
    const prev3 = series[Math.max(0, idx - 3)];
    const recent3 = series.slice(Math.max(0, idx - 2), idx + 1);

    const topMean = windowSlice.reduce((s, x) => s + x.topLongPct, 0) / windowSlice.length;
    const takerAvg3 = recent3.reduce((s, x) => s + x.takerRatio, 0) / recent3.length;

    const hasPrice = cur.price > 0 && cur.ema20 > 0 && prev3.price > 0;
    const hasOI = cur.oi > 0 && prev3.oi > 0;

    const priceChange3 = hasPrice ? ((cur.price - prev3.price) / prev3.price) * 100 : 0;
    const oiChange3 = hasOI ? ((cur.oi - prev3.oi) / prev3.oi) * 100 : 0;
    const topDelta = cur.topLongPct - topMean;
    const topChange3 = cur.topLongPct - prev3.topLongPct;
    const retailChange3 = cur.retailLongPct - prev3.retailLongPct;

    const metrics = {
      period,
      hasPrice,
      hasOI,
      price: cur.price,
      ema20: cur.ema20,
      priceChange3,
      oiChange3,
      takerRatio: cur.takerRatio,
      takerAvg3,
      topLongPct: cur.topLongPct,
      topDelta,
      topChange3,
      retailLongPct: cur.retailLongPct,
      retailChange3
    };

    return {
      ...cur,
      takerAvg3,
      priceChange3,
      oiChange3,
      topDelta,
      bias: classifyBias(metrics)
    };
  });

  return {
    latest: rows[rows.length - 1],
    history: rows.slice(-5).reverse()
  };
}

// --- SCORING ENGINE V2 (PRICE + OI + DELTA ORDER FLOW) ---
function classifyBias(m) {
  const thresh = PRICE_MOVE_THRESH[m.period] || 0.45;
  const belowEma = m.hasPrice && m.price < m.ema20;
  const isDumping = m.hasPrice && m.priceChange3 <= -thresh;
  const isPumping = m.hasPrice && m.priceChange3 >= thresh;

  // 1. CẢNH BÁO ĐẶC BIỆT (ƯU TIÊN CAO NHẤT)
  if (isDumping && m.takerAvg3 >= 1.03) {
    return {
      verdict: "SELL_ABSORB",
      shortLabel: "SELL ABSORB",
      cssClass: "bear",
      reason: `Cảnh báo Tường Bán đè giá: Giá rớt ${m.priceChange3.toFixed(2)}% dù Taker mua mạnh (TB 3 nến: ${m.takerAvg3.toFixed(2)}). Lực bắt đáy đang bị hấp thụ.`
    };
  }

  if (belowEma && isDumping && (m.retailChange3 >= 1.2 || m.retailLongPct >= 62)) {
    const oiText = m.hasOI ? `, OI ${m.oiChange3 >= 0 ? "+" : ""}${m.oiChange3.toFixed(1)}%` : "";
    return {
      verdict: "FALL_KNIFE",
      shortLabel: "FALL KNIFE",
      cssClass: "bear",
      reason: `Cảnh báo Bắt Dao Rơi: Giá dưới EMA20 (${m.priceChange3.toFixed(2)}%${oiText}), Đám đông FOMO bắt đáy (${m.retailLongPct.toFixed(1)}% L).`
    };
  }

  if (m.topDelta <= -1.5 && m.retailLongPct >= 62 && (m.takerAvg3 <= 0.96 || (m.hasOI && m.oiChange3 <= -0.8))) {
    return {
      verdict: "BULL_TRAP",
      shortLabel: "BULL TRAP",
      cssClass: "bear",
      reason: `Bẫy Tăng: Cá mập xả Long (${m.topDelta.toFixed(1)}% so với nền), đám đông kẹt Long (${m.retailLongPct.toFixed(1)}%).`
    };
  }

  if (m.topDelta >= 1.5 && m.topChange3 >= 1.2 && m.retailChange3 <= -1.2 && (!m.hasPrice || m.priceChange3 > -thresh * 1.5)) {
    return {
      verdict: "BEAR_TRAP",
      shortLabel: "BEAR TRAP",
      cssClass: "bull",
      reason: `Bẫy Giảm: Đám đông hoảng loạn bán (${m.retailChange3.toFixed(1)}% Long) trong khi Cá mập gom (+${m.topDelta.toFixed(1)}% so với nền).`
    };
  }

  // 2. CHẤM ĐIỂM ĐA NHÂN TỐ
  let score = 0;
  const notes = [];

  // Trụ cột 1: Giá & EMA20
  if (m.hasPrice) {
    if (belowEma) {
      score -= 1.5;
      notes.push("Dưới EMA20");
    } else {
      score += 1.5;
      notes.push("Trên EMA20");
    }

    if (isDumping) {
      score -= 1.0;
      notes.push(`Giá giảm ${m.priceChange3.toFixed(2)}%`);
    } else if (isPumping) {
      score += 1.0;
      notes.push(`Giá tăng +${m.priceChange3.toFixed(2)}%`);
    }
  }

  // Trụ cột 2: Giá + Open Interest
  if (m.hasPrice && m.hasOI) {
    if (m.priceChange3 < -thresh * 0.4) {
      if (m.oiChange3 >= 0.8) {
        score -= 1.5;
        notes.push(`Short mới mở (OI +${m.oiChange3.toFixed(1)}%)`);
      } else if (m.oiChange3 <= -0.8) {
        score -= 1.0;
        notes.push(`Thanh lý Long (OI ${m.oiChange3.toFixed(1)}%)`);
      }
    } else if (m.priceChange3 > thresh * 0.4) {
      if (m.oiChange3 >= 0.8) {
        score += 1.5;
        notes.push(`Long mới mở (OI +${m.oiChange3.toFixed(1)}%)`);
      } else if (m.oiChange3 <= -0.8) {
        score += 0.3;
        notes.push(`Hồi đóng Short (OI ${m.oiChange3.toFixed(1)}%)`);
      }
    }
  }

  // Trụ cột 3: Taker Momentum trung bình 3 nến
  if (m.takerAvg3 >= 1.05 && !isDumping) {
    score += 1.0;
    notes.push(`Taker mua (${m.takerAvg3.toFixed(2)})`);
  } else if (m.takerAvg3 <= 0.95) {
    score -= 1.0;
    notes.push(`Taker bán (${m.takerAvg3.toFixed(2)})`);
  }

  // Trụ cột 4: Top Traders Delta
  if (m.topDelta <= -1.2 || m.topChange3 <= -1.5) {
    score -= 1.0;
    notes.push(`Cá mập giảm Long (${m.topDelta.toFixed(1)}%)`);
  } else if (m.topDelta >= 1.2 || m.topChange3 >= 1.5) {
    score += 1.0;
    notes.push(`Cá mập tăng Long (+${m.topDelta.toFixed(1)}%)`);
  }

  // 3. KHÓA AN TOÀN & KẾT LUẬN
  if (belowEma && m.priceChange3 < 0 && score > 0) {
    score = 0;
  }

  const detail = notes.length ? notes.join(" | ") : "Chưa có chênh lệch rõ rệt";

  if (score <= -2.0) {
    return {
      verdict: score <= -3.5 ? "STRONG_BEAR" : "BEARISH",
      shortLabel: score <= -3.5 ? "STRONG BEAR" : "BEAR",
      cssClass: "bear",
      reason: `Phe BÁN kiểm soát (Score ${score.toFixed(1)}): ${detail}.`
    };
  }
  if (score >= 2.0) {
    return {
      verdict: score >= 3.5 ? "STRONG_BULL" : "BULLISH",
      shortLabel: score >= 3.5 ? "STRONG BULL" : "BULL",
      cssClass: "bull",
      reason: `Phe MUA kiểm soát (Score +${score.toFixed(1)}): ${detail}.`
    };
  }

  return {
    verdict: "SIDEWAY",
    shortLabel: "SIDEWAY",
    cssClass: "neutral",
    reason: `Giằng co / Nhiễu tín hiệu (Score ${score.toFixed(1)}): ${detail}.`
  };
}

// --- TRADINGVIEW TECHNICAL ANALYSIS WIDGET ---
function renderTradingViewWidget(interval) {
  const container = document.getElementById("tv-widget-container");
  if (!container) return;
  container.innerHTML = "";

  const wrapper = document.createElement("div");
  wrapper.className = "tradingview-widget-container";
  const widgetDiv = document.createElement("div");
  widgetDiv.className = "tradingview-widget-container__widget";
  wrapper.appendChild(widgetDiv);

  const script = document.createElement("script");
  script.type = "text/javascript";
  script.src = "https://s3.tradingview.com/external-embedding/embed-widget-technical-analysis.js";
  script.async = true;
  script.textContent = JSON.stringify({
    interval: interval,
    width: "100%",
    isTransparent: true,
    height: 360,
    symbol: "OANDA:XAUUSD",
    showIntervalTabs: false,
    displayMode: "single",
    locale: "vi_VN",
    colorTheme: "dark"
  });

  wrapper.appendChild(script);
  container.appendChild(wrapper);
}

// --- RENDER UI ---
function formatTimeVN(ms) {
  return new Date(Number(ms)).toLocaleString("vi-VN", {
    hour: "2-digit",
    minute: "2-digit",
    day: "2-digit",
    month: "2-digit"
  });
}

function getBadgeText(verdict) {
  switch (verdict) {
    case "SELL_ABSORB": return "⚠ SELL ABSORB (TƯỜNG BÁN ĐÈ GIÁ)";
    case "FALL_KNIFE":  return "⚠ FALL KNIFE (CẢNH BÁO BẮT DAO RƠI)";
    case "BULL_TRAP":   return "⚠ BULL TRAP (CẢNH BÁO BẪY TĂNG)";
    case "BEAR_TRAP":   return "⚠ BEAR TRAP (CẢNH BÁO BẪY GIẢM)";
    case "STRONG_BEAR": return "▼▼ STRONG BEAR (PHE BÁN ÁP ĐẢO MẠNH)";
    case "BEARISH":     return "▼ BEAR (PHE BÁN ÁP ĐẢO)";
    case "STRONG_BULL": return "▲▲ STRONG BULL (PHE MUA ÁP ĐẢO MẠNH)";
    case "BULLISH":     return "▲ BULL (PHE MUA ÁP ĐẢO)";
    default:            return "◆ SIDEWAY (GIẰNG CO)";
  }
}

function renderActiveView() {
  const data = cache[activeTf];
  if (!data) return;

  const { latest, history } = data;
  const tfName = TF_LABELS[activeTf];

  if (livePrice !== null) {
    document.getElementById("live-price").textContent = `$${livePrice.toFixed(2)}`;
  }

  document.getElementById("active-tf-label").textContent = tfName;
  document.getElementById("tv-tf-label").textContent = tfName;
  document.getElementById("table-tf-label").textContent = tfName;

  // Verdict badge
  const badge = document.getElementById("verdict-badge");
  badge.textContent = getBadgeText(latest.bias.verdict);
  badge.className = `verdict-badge ${latest.bias.cssClass}`;
  document.getElementById("verdict-reason").textContent = latest.bias.reason;

  // Buy / Sell Ratio Bar
  document.getElementById("taker-buy-pct").textContent = `${latest.buyPct.toFixed(1)}%`;
  document.getElementById("taker-sell-pct").textContent = `${latest.sellPct.toFixed(1)}%`;
  document.getElementById("taker-buy-bar").style.width = `${latest.buyPct}%`;
  document.getElementById("taker-sell-bar").style.width = `${latest.sellPct}%`;

  // Card 1: Taker
  document.getElementById("metric-taker").textContent = latest.takerRatio.toFixed(3);
  const takerStatus = document.getElementById("metric-taker-status");
  if (latest.takerAvg3 >= 1.05) {
    takerStatus.textContent = `Mua chủ động (TB 3 nến: ${latest.takerAvg3.toFixed(2)})`;
    takerStatus.className = "ind-status text-bull";
  } else if (latest.takerAvg3 <= 0.95) {
    takerStatus.textContent = `Bán chủ động (TB 3 nến: ${latest.takerAvg3.toFixed(2)})`;
    takerStatus.className = "ind-status text-bear";
  } else {
    takerStatus.textContent = `Cân bằng (TB 3 nến: ${latest.takerAvg3.toFixed(2)})`;
    takerStatus.className = "ind-status text-neutral";
  }

  // Card 2: Top Traders (hiển thị kèm Delta so với nền 20 nến)
  document.getElementById("metric-top").textContent = `${latest.topLongPct.toFixed(1)}% L / ${(100 - latest.topLongPct).toFixed(1)}% S`;
  const topStatus = document.getElementById("metric-top-status");
  const deltaSign = latest.topDelta >= 0 ? "+" : "";
  if (latest.topDelta >= 1.2) {
    topStatus.textContent = `Cá mập gom thêm Long (${deltaSign}${latest.topDelta.toFixed(1)}% vs nền)`;
    topStatus.className = "ind-status text-bull";
  } else if (latest.topDelta <= -1.2) {
    topStatus.textContent = `Cá mập đang xả Long (${deltaSign}${latest.topDelta.toFixed(1)}% vs nền)`;
    topStatus.className = "ind-status text-bear";
  } else {
    topStatus.textContent = `Cá mập giữ nền (${deltaSign}${latest.topDelta.toFixed(1)}% vs nền)`;
    topStatus.className = "ind-status text-neutral";
  }

  // Card 3: Retail
  document.getElementById("metric-retail").textContent = `${latest.retailLongPct.toFixed(1)}% L / ${(100 - latest.retailLongPct).toFixed(1)}% S`;
  const retailStatus = document.getElementById("metric-retail-status");
  if (latest.retailLongPct >= 62) {
    retailStatus.textContent = "Đám đông FOMO Long cao (Cảnh báo quét SL)";
    retailStatus.className = "ind-status text-bear";
  } else if (latest.retailLongPct <= 38) {
    retailStatus.textContent = "Đám đông hoảng loạn Short (Cảnh báo bẫy)";
    retailStatus.className = "ind-status text-bull";
  } else {
    retailStatus.textContent = "Tâm lý đám đông bình thường";
    retailStatus.className = "ind-status text-muted";
  }

  // History Table
  const tbody = document.getElementById("history-tbody");
  tbody.innerHTML = history.map(row => `
    <tr>
      <td>${formatTimeVN(row.timestamp)} ${row.isLive ? '<span class="tag neutral">LIVE</span>' : ''}</td>
      <td><strong>${row.takerRatio.toFixed(3)}</strong></td>
      <td class="${row.buyPct >= 50 ? "text-bull" : "text-bear"}">${row.buyPct.toFixed(1)}%</td>
      <td class="${row.topDelta >= 0 ? "text-bull" : "text-bear"}">${row.topLongPct.toFixed(1)}% (${row.topDelta >= 0 ? "+" : ""}${row.topDelta.toFixed(1)}%)</td>
      <td>${row.retailLongPct.toFixed(1)}%</td>
      <td><span class="tag ${row.bias.cssClass}">${row.bias.shortLabel}</span></td>
    </tr>
  `).join("");
}

function renderMTF() {
  TIMEFRAMES.forEach(tf => {
    const el = document.getElementById(`mtf-${tf}`);
    const data = cache[tf];
    if (!el || !data) return;
    el.textContent = data.latest.bias.shortLabel;
    el.className = `tag ${data.latest.bias.cssClass}`;
  });
}

// --- MAIN LOOP ---
async function updateAll() {
  const errEl = document.getElementById("error-banner");
  errEl.classList.add("hidden");

  try {
    const [priceData, ...tfResults] = await Promise.all([
      fetchJson(`${FAPI_BASE}/fapi/v1/ticker/price?symbol=${SYMBOL}`),
      ...TIMEFRAMES.map(async tf => [tf, await fetchOrderFlow(tf, 24)])
    ]);

    livePrice = parseFloat(priceData.price);
    tfResults.forEach(([tf, data]) => {
      cache[tf] = data;
    });

    renderMTF();
    renderActiveView();
    document.getElementById("last-updated").textContent =
      `Cập nhật lúc ${new Date().toLocaleTimeString("vi-VN")}`;
  } catch (err) {
    console.error(err);
    errEl.textContent = `Lỗi lấy dữ liệu Order Flow: ${err.message}. Kiểm tra mạng hoặc thử lại.`;
    errEl.classList.remove("hidden");
  }
}

// --- EVENTS ---
document.getElementById("tf-buttons").addEventListener("click", e => {
  const btn = e.target.closest(".tf-btn");
  if (!btn) return;
  document.querySelectorAll(".tf-btn").forEach(b => b.classList.remove("active"));
  btn.classList.add("active");
  activeTf = btn.dataset.tf;
  renderActiveView();
  renderTradingViewWidget(activeTf);
});

document.getElementById("refresh-btn").addEventListener("click", () => {
  updateAll();
  renderTradingViewWidget(activeTf);
});

// Init
updateAll();
renderTradingViewWidget(activeTf);
setInterval(updateAll, 60000);
