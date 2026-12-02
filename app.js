// Ngưỡng biến động giá 3 nến được xem là "mạnh" cho XAU theo từng khung
const PRICE_MOVE_THRESH = { "30m": 0.35, "1h": 0.55, "4h": 0.95 }; // đơn vị: %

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
  if (!sourceArr || !sourceArr.length) return null;
  let best = sourceArr[sourceArr.length - 1];
  let minDiff = Infinity;
  for (const item of sourceArr) {
    const diff = Math.abs(item.timestamp - targetTs);
    if (diff < minDiff) {
      minDiff = diff;
      best = item;
    }
  }
  return best;
}

async function fetchOrderFlow(period, limit = 24) {
  const [klines, oiHist, taker, topPos, retailAcc] = await Promise.all([
    fetchJson(`${FAPI_BASE}/fapi/v1/klines?symbol=${SYMBOL}&interval=${period}&limit=${limit + 10}`),
    fetchJson(`${FAPI_BASE}/futures/data/openInterestHist?symbol=${SYMBOL}&period=${period}&limit=${limit}`),
    fetchJson(`${FAPI_BASE}/futures/data/takerlongshortRatio?symbol=${SYMBOL}&period=${period}&limit=${limit}`),
    fetchJson(`${FAPI_BASE}/futures/data/topLongShortPositionRatio?symbol=${SYMBOL}&period=${period}&limit=${limit}`),
    fetchJson(`${FAPI_BASE}/futures/data/globalLongShortAccountRatio?symbol=${SYMBOL}&period=${period}&limit=${limit}`)
  ]);

  // Tính EMA20 từ dữ liệu nến
  const closes = klines.map(k => parseFloat(k[4]));
  const ema20Arr = calcEMA(closes, 20);
  const klineObjs = klines.map((k, i) => ({
    timestamp: k[0],
    open: parseFloat(k[1]),
    high: parseFloat(k[2]),
    low: parseFloat(k[3]),
    close: parseFloat(k[4]),
    ema20: ema20Arr[i]
  }));

  // Chuẩn hóa chuỗi dữ liệu theo timestamp của Taker
  const series = taker.map(t => {
    const ts = t.timestamp;
    const buyVol = parseFloat(t.buyVol);
    const sellVol = parseFloat(t.sellVol);
    const totalVol = buyVol + sellVol;
    const buyPct = totalVol > 0 ? (buyVol / totalVol) * 100 : 50;

    const topItem = alignByTimestamp(topPos, ts);
    const retailItem = alignByTimestamp(retailAcc, ts);
    const oiItem = alignByTimestamp(oiHist, ts);
    const kItem = alignByTimestamp(klineObjs, ts);

    return {
      timestamp: ts,
      takerRatio: parseFloat(t.buySellRatio),
      buyPct,
      sellPct: 100 - buyPct,
      topLongPct: topItem ? parseFloat(topItem.longAccount) * 100 : 50,
      retailLongPct: retailItem ? parseFloat(retailItem.longAccount) * 100 : 50,
      oi: oiItem ? parseFloat(oiItem.sumOpenInterest) : 0,
      price: kItem ? kItem.close : 0,
      ema20: kItem ? kItem.ema20 : 0
    };
  });

  // Tính Delta & chấm điểm cho từng mốc
  const rows = series.map((cur, idx) => {
    const winStart = Math.max(0, idx - 19);
    const windowSlice = series.slice(winStart, idx + 1);
    const prev3 = series[Math.max(0, idx - 3)];
    const recent3 = series.slice(Math.max(0, idx - 2), idx + 1);

    const topMean = windowSlice.reduce((s, x) => s + x.topLongPct, 0) / windowSlice.length;
    const takerAvg3 = recent3.reduce((s, x) => s + x.takerRatio, 0) / recent3.length;

    const priceChange3 = prev3.price > 0 ? ((cur.price - prev3.price) / prev3.price) * 100 : 0;
    const oiChange3 = prev3.oi > 0 ? ((cur.oi - prev3.oi) / prev3.oi) * 100 : 0;
    const topDelta = cur.topLongPct - topMean;           // Độ lệch so với nền 20 nến
    const topChange3 = cur.topLongPct - prev3.topLongPct; // Biến thiên 3 nến
    const retailChange3 = cur.retailLongPct - prev3.retailLongPct;

    const metrics = {
      period,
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
  const belowEma = m.price < m.ema20;
  const isDumping = m.priceChange3 <= -thresh;
  const isPumping = m.priceChange3 >= thresh;

  // 1. CẢNH BÁO ĐẶC BIỆT (ƯU TIÊN CAO NHẤT)

  // A. Hấp thụ bán (Sell Absorption): Giá giảm mạnh nhưng Taker vẫn mua vào -> Húc tường Limit Sell
  if (isDumping && m.takerAvg3 >= 1.03) {
    return {
      verdict: "BULL_TRAP",
      shortLabel: "SELL ABSORB",
      cssClass: "bear",
      reason: `Cảnh báo Tường Bán đè giá: Giá rớt ${m.priceChange3.toFixed(2)}% dù Taker mua mạnh (${m.takerAvg3.toFixed(2)}). Lực bắt đáy đang bị hấp thụ.`
    };
  }

  // B. Bắt dao rơi (Falling Knife): Giá thủng EMA20 + rơi mạnh + Retail lao vào Long
  if (belowEma && isDumping && (m.retailChange3 >= 1.2 || m.retailLongPct >= 62)) {
    return {
      verdict: "BEARISH",
      shortLabel: "FALL KNIFE",
      cssClass: "bear",
      reason: `Cảnh báo Bắt Dao Rơi: Giá dưới EMA20 (${m.priceChange3.toFixed(2)}%), OI ${m.oiChange3 >= 0 ? "+" : ""}${m.oiChange3.toFixed(1)}%, Đám đông FOMO bắt đáy (${m.retailLongPct.toFixed(1)}% L).`
    };
  }

  // C. Bull Trap cổ điển: Giá tăng yếu/rút râu, OI giảm (hồi ảo) & Cá mập xả Long so với nền
  if (m.topDelta <= -1.5 && m.retailLongPct >= 62 && (m.takerAvg3 <= 0.96 || m.oiChange3 <= -0.8)) {
    return {
      verdict: "BULL_TRAP",
      shortLabel: "BULL TRAP",
      cssClass: "bear",
      reason: `Bẫy Tăng: Cá mập đang xả vị thế Long (${m.topDelta.toFixed(1)}% so với nền), đám đông kẹt Long (${m.retailLongPct.toFixed(1)}%).`
    };
  }

  // D. Bear Trap: Giá bị đạp nhưng Cá mập gom mạnh so với nền + Đám đông cắt lỗ/bán tháo
  if (m.topDelta >= 1.5 && m.topChange3 >= 1.2 && m.retailChange3 <= -1.2 && m.priceChange3 > -thresh * 1.5) {
    return {
      verdict: "BEAR_TRAP",
      shortLabel: "BEAR TRAP",
      cssClass: "bull",
      reason: `Bẫy Giảm: Đám đông hoảng loạn bán (${m.retailChange3.toFixed(1)}% Long) trong khi Cá mập âm thầm gom (+${m.topDelta.toFixed(1)}% so với nền).`
    };
  }

  // 2. CHẤM ĐIỂM ĐA NHÂN TỐ
  let score = 0;
  const notes = [];

  // Trụ cột 1: Xu hướng giá & EMA20 (±2.5 điểm)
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

  // Trụ cột 2: Ma trận Giá + Open Interest (±1.5 điểm)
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
      score += 0.3; // Hồi do đóng Short -> cộng rất nhẹ
      notes.push(`Hồi đóng Short (OI ${m.oiChange3.toFixed(1)}%)`);
    }
  }

  // Trụ cột 3: Taker Momentum trung bình 3 nến (±1.0 điểm)
  if (m.takerAvg3 >= 1.05 && !isDumping) {
    score += 1.0;
    notes.push(`Taker mua (${m.takerAvg3.toFixed(2)})`);
  } else if (m.takerAvg3 <= 0.95) {
    score -= 1.0;
    notes.push(`Taker bán (${m.takerAvg3.toFixed(2)})`);
  }

  // Trụ cột 4: Top Traders DELTA (thay cho mốc cứng 52/48) (±1.0 điểm)
  if (m.topDelta <= -1.2 || m.topChange3 <= -1.5) {
    score -= 1.0;
    notes.push(`Cá mập giảm Long (${m.topDelta.toFixed(1)}%)`);
  } else if (m.topDelta >= 1.2 || m.topChange3 >= 1.5) {
    score += 1.0;
    notes.push(`Cá mập tăng Long (+${m.topDelta.toFixed(1)}%)`);
  }

  // 3. QUY TẮC AN TOÀN & KẾT LUẬN
  // Khóa cứng: Đang dưới EMA20 và giá rơi thì không được báo BULL
  if (belowEma && m.priceChange3 < 0 && score > 0) {
    score = 0;
  }

  const detail = notes.join(" | ");

  if (score <= -2.0) {
    return {
      verdict: "BEARISH",
      shortLabel: score <= -3.5 ? "STRONG BEAR" : "BEAR",
      cssClass: "bear",
      reason: `Phe BÁN kiểm soát (Score ${score.toFixed(1)}): ${detail}.`
    };
  }
  if (score >= 2.0) {
    return {
      verdict: "BULLISH",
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
