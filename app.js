// XAUUSD Scanner v2.5 — Binance XAUTUSDT primary, M5/M15, closed-candle-only scoring
// v2.5: RANGE 2 NẾN + ATR(14) + SL GỢI Ý, chỉ ở M30/H1/H4, CHỈ HIỂN THỊ.
//   Theo cách cộng đồng ForexFactory / TradingView đặt SL: cấu trúc trước, ATR sau.
//   SL Long = đáy thấp nhất 2 nến đóng gần nhất − 0.5×ATR(14); SL Short = đỉnh cao
//   nhất 2 nến + 0.5×ATR. Nếu SL cấu trúc cách giá đóng < 1×ATR (nằm trong nhiễu
//   bình thường — ví dụ H1 08/12: giá đóng 3762.72, đáy 2 nến 3761.54, chỉ cách
//   $1.18) thì fallback sang SL biến động thuần 1.5×ATR từ giá đóng, và gắn cờ ⚠.
//   Range 1 nến = high−low nến đóng gần nhất; Range 2 nến = cao nhất−thấp nhất
//   2 nến đóng gần nhất; ATR(14) Wilder trên toàn bộ nến đóng đã lấy về (120).
//   Không đổi classifyBias / scoring / verdict. Tính từ klines đã fetch sẵn,
//   không thêm request API. Áp dụng cho cả 3 mã (XAU/BTC/DXY) vì chỉ dùng high/low/close.
// v2.4: CHỈ THÊM HIỂN THỊ, không đổi cách chấm nến đã đóng (classifyBias giữ nguyên).
//   - Cảnh báo nến đang chạy ngược verdict: nếu verdict BULL/STRONG BULL (kể cả
//     BULL SỚM) mà nến đang chạy dưới EMA20 hoặc taker 1 nến < 1.0 thì hiện
//     "Nến đang chạy ngược BULL — chờ đóng nến" (gương ngược cho BEAR). Đây là
//     đúng case 16:12 ngày 07/12/2026: M5 vẫn BULL score +2.5, taker TB3 1.20,
//     trong khi nến đang chạy đã rớt xuống $3,758.19, M15 taker live chỉ 0.756.
//   - Cờ dòng tiền H4 cạnh verdict H4: khi OI H4 đổi >= 0.8% thì hiện cờ,
//     ví dụ "Thanh lý Long (OI -4.9%)" / "Long mới mở (OI +1.2%)".
//   - liveCandle giờ mang thêm ema20 / takerRatio / buyPct của nến đang chạy
//     để hàm cảnh báo dùng được; các helper là hàm thuần, có test ở sim_reversal.js.
// v2.3: thêm verdict EARLY_BULL ("BULL SỚM — CHỜ XÁC NHẬN"). BULL thường chỉ đủ
//   điểm khi score >= 2.0 (trên EMA20 +1.5, taker TB3 >= 1.05 +1.0), tức là xác
//   nhận muộn, sau khi giá đã chạy. EARLY_BULL bắt lúc score còn 0.5–<2.0 nhưng
//   các thành phần đang xoay chiều cùng lúc: vừa lấy lại EMA20 (reclaimedEma)
//   hoặc taker nến hiện tại >= 1.05 và đang tăng, taker TB3 gần ngưỡng mua,
//   cá mập không còn xả, retail chưa FOMO (>= 62% sẽ chặn), và OI không thanh
//   lý long (oiChange3 <= -0.8% sẽ chặn — đúng case H4 16:12 ngày 07/12/2026,
//   OI -4.9%). EARLY_BULL KHÔNG phải lệnh mua: nó chỉ nói "đủ 4 điều kiện sớm",
//   vẫn cần nến M5 đóng lại + M15/H1 đồng thuận (xem ghi chú đa khung ở render).
// v2.2: thêm chuyển mã XAUUSD / BTCUSD / DXY + nút Check tương quan XAU–DXY.
//   - XAU: Binance XAUTUSDT (giá + order flow) / TV OANDA:XAUUSD.
//   - BTC: Binance BTCUSDT (giá + order flow, cùng endpoint Binance) / TV BINANCE:BTCUSDT.
//   - DXY: Yahoo DX-Y.NYB qua proxy CORS (chỉ giá + EMA, KHÔNG có order flow)
//     / TV TVC:DXY. DXY không có trên Binance futures nên không thể có OI/taker.
//   - Nút Check tương quan: Pearson trên log-return của 100 nến H1 đã đóng
//     của XAU và DXY + xu hướng riêng từng bên (3 nến + EMA20). Chỉ là đo lường
//     thống kê, KHÔNG phải tín hiệu mua/bán.
// Thay đổi so với v1:
//  1. Thêm M5, M15; ngưỡng biến động 3 nến co theo căn thời gian (xem PRICE_MOVE_THRESH).
//  2. Tách nguồn giá thành "provider": Binance XAUTUSDT (mặc định, giữ nguyên
//     order flow) / Yahoo GC=F / Twelve Data XAU/USD. Chỉ Binance mới có OI,
//     taker, top-trader, retail — các provider khác chỉ có giá, scoring tự
//     hạ cấp về giá + EMA.
//  3. Kết luận (verdict) CHỈ chấm trên nến ĐÃ ĐÓNG. Nến đang chạy chỉ hiển thị
//     riêng dạng "tạm thời", không tính vào badge.
//  4. EMA20 warm-up trên 120 nến thay vì 34 nến; chỉ chấm 24 nến đóng gần nhất.
//  5. Kiểm tra độ tươi dữ liệu (staleness): tuổi của nến đóng gần nhất và của
//     dữ liệu order-flow; quá cũ thì gắn cờ DỮ LIỆU CŨ ở dòng cập nhật.
//  6. alignByTimestamp() có giới hạn tuổi tối đa — dữ liệu quá cũ không còn
//     được dùng lén nữa. top/retail chuyển sang fetchJsonSafe: một endpoint
//     ratio hỏng không còn giết cả lần cập nhật.
// UI contract giữ nguyên: cùng element ID, cùng nhãn verdict, index.html
// không cần sửa (nút M5/M15 và ô MTF được tạo thêm bằng JS nếu chưa có).

// --- CẤU HÌNH PROVIDER GIÁ ---
// Đổi PRICE_PROVIDER để đổi nguồn giá chính. Mặc định "binance" để giữ order flow.
// "yahoo"  : GC=F là COMEX gold futures, KHÔNG phải spot XAUUSD — chênh (basis)
//            với spot thường vài chục USD; và Yahoo KHÔNG trả dữ liệu cho XAUUSD=X
//            (đã kiểm chứng qua tài liệu tháng 9/2026), nên đừng đổi symbol sang XAUUSD=X.
//            Yahoo cũng không gửi header CORS, nên phải đi qua proxy.cors.dev.
// "twelve": XAU/USD spot thật, nhưng CẦN API key (điền TWELVE_API_KEY bên dưới)
//            và free tier chỉ 800 request/ngày, 8/phút.
const PRICE_PROVIDER = "binance"; // "binance" | "yahoo" | "twelve"
const TWELVE_API_KEY = ""; // <-- điền key Twelve Data nếu dùng provider "twelve"
const CORS_PROXY = "https://proxy.cors.dev/"; // proxy CORS công khai, không cần key

// --- CẤU HÌNH MÃ GIAO DỊCH (đổi mã ở đây, không sửa logic chấm điểm) ---
const SYMBOLS = {
  XAU: { label: "XAUUSD", tvSymbol: "OANDA:XAUUSD", provider: "binance",
         binanceSymbol: "XAUTUSDT", yahooSymbol: null, hasOrderFlow: true,
         priceLabel: "GIÁ XAUTUSDT (SPOT GOLD 1:1)", pricePrefix: "$", decimals: 2 },
  BTC: { label: "BTCUSD", tvSymbol: "BINANCE:BTCUSDT", provider: "binance",
         binanceSymbol: "BTCUSDT", yahooSymbol: null, hasOrderFlow: true,
         priceLabel: "GIÁ BTCUSDT", pricePrefix: "$", decimals: 2 },
  DXY: { label: "DXY", tvSymbol: "TVC:DXY", provider: "yahoo",
         binanceSymbol: null, yahooSymbol: "DX-Y.NYB", hasOrderFlow: false,
         priceLabel: "CHỈ SỐ DXY (YAHOO)", pricePrefix: "", decimals: 2 }
};
let activeSymbol = "XAU"; // mã đang xem: "XAU" | "BTC" | "DXY"
const SYMBOL = "XAUTUSDT"; // giữ lại để tương thích: mã Binance của XAU (mặc định)
const FAPI_BASE = "https://fapi.binance.com";
const TIMEFRAMES = ["5m", "15m", "30m", "1h", "4h"];
const TF_LABELS = { "5m": "M5", "15m": "M15", "30m": "M30", "1h": "H1", "4h": "H4" };
const TF_MINUTES = { "5m": 5, "15m": 15, "30m": 30, "1h": 60, "4h": 240 };
// Ngưỡng % biến động 3 nến, co theo căn bậc hai của thời gian (độ lệch chuẩn của
// biến động giá tăng ~ sqrt(thời gian), không tăng tuyến tính):
//   M30 0.35% (gốc v1, 3 nến = 90 phút) -> M15 (45 phút): 0.35*sqrt(0.5)=0.25%
//   -> M5 (15 phút): 0.35*sqrt(1/6)=0.14% ~ làm tròn 0.15%.
// Ở vàng ~$4.000: M5 0.15% ≈ $6, M15 0.25% ≈ $10, M30 0.35% ≈ $14,
// H1 0.55% ≈ $22, H4 0.95% ≈ $38. % tự co giãn theo giá, không cần sửa khi vàng đổi giá.
const PRICE_MOVE_THRESH = { "5m": 0.15, "15m": 0.25, "30m": 0.35, "1h": 0.55, "4h": 0.95 };
const EMA_WARMUP_CANDLES = 120; // số nến lấy về để warm-up EMA20 (v1 chỉ lấy 34)
const SCORE_WINDOW = 24;         // số nến ĐÃ ĐÓNG gần nhất được chấm điểm

// --- v2.5: RANGE + SL GỢI Ý (M30/H1/H4) ---
const RANGE_SL_TFS = ["30m", "1h", "4h"]; // chỉ tính SL gợi ý ở 3 khung cấu trúc
const ATR_PERIOD = 14;          // chu kỳ ATR, chuẩn Wilder / cộng đồng
const RANGE_SL_BUFFER_ATR = 0.5; // buffer vượt swing = 0.5×ATR (cộng đồng: 0.5–1.5)
const RANGE_SL_MIN_DIST_ATR = 1.0; // SL phải cách giá đóng ≥ 1×ATR, nếu không là nhiễu
const RANGE_SL_FALLBACK_ATR = 1.5; // fallback: SL biến động thuần 1.5×ATR từ giá đóng

const PROVIDERS = {
  binance: { label: "Binance XAUTUSDT", hasOrderFlow: true },
  yahoo:   { label: "Yahoo GC=F (COMEX futures)", hasOrderFlow: false, symbol: "GC=F" },
  twelve:  { label: "Twelve Data XAU/USD", hasOrderFlow: false, symbol: "XAU/USD" }
};

let activeTf = "5m"; // mặc định xem M5 trước, rồi M15, M30...
let cache = {};
let livePrice = null;

// --- API FETCH ---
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

// Tìm item gần timestamp nhất, NHƯNG bỏ qua nếu quá cũ (maxAgeMs).
// v1 không có giới hạn này nên dữ liệu ratio/OI cũ nhiều giờ vẫn được dùng lén.
function alignByTimestamp(sourceArr, targetTs, maxAgeMs = Infinity) {
  if (!Array.isArray(sourceArr) || !sourceArr.length) return null;
  const target = Number(targetTs);
  let best = null;
  let minDiff = Infinity;
  for (const item of sourceArr) {
    const diff = Math.abs(Number(item.timestamp) - target);
    if (diff < minDiff) {
      minDiff = diff;
      best = item;
    }
  }
  return minDiff <= maxAgeMs ? best : null;
}

// --- PROVIDER NẾN: trả về mảng nến chuẩn hoá, cũ -> mới ---
// Mỗi nến: { openTime, open, high, low, close, volume, closeTime } (ms, USD)
const YAHOO_INTERVAL = { "5m": "5m", "15m": "15m", "30m": "30m", "1h": "60m", "4h": "1h" };
const TWELVE_INTERVAL = { "5m": "5min", "15m": "15min", "30m": "30min", "1h": "1h", "4h": "4h" };

function resampleCandles(candles, factor) {
  // Gộp `factor` nến liên tiếp thành 1 nến (dùng cho Yahoo 4h = 4 x 1h).
  const out = [];
  for (let i = 0; i + factor <= candles.length; i += factor) {
    const g = candles.slice(i, i + factor);
    out.push({
      openTime: g[0].openTime,
      open: g[0].open,
      high: Math.max(...g.map(c => c.high)),
      low: Math.min(...g.map(c => c.low)),
      close: g[g.length - 1].close,
      volume: g.reduce((s, c) => s + (c.volume || 0), 0),
      closeTime: g[g.length - 1].closeTime
    });
  }
  return out;
}

async function fetchKlines(provider, interval, limit = EMA_WARMUP_CANDLES, yahooSymbol = "GC=F", binanceSymbol = SYMBOL) {
  if (provider === "binance") {
    const raw = await fetchJson(
      `${FAPI_BASE}/fapi/v1/klines?symbol=${binanceSymbol}&interval=${interval}&limit=${limit}`
    );
    if (!Array.isArray(raw) || !raw.length) throw new Error(`Không có dữ liệu nến cho khung ${interval}`);
    return raw.map(k => ({
      openTime: Number(k[0]), open: parseFloat(k[1]), high: parseFloat(k[2]),
      low: parseFloat(k[3]), close: parseFloat(k[4]), volume: parseFloat(k[5]),
      closeTime: Number(k[6]), takerBuyVol: parseFloat(k[9]) || 0
    }));
  }

  if (provider === "yahoo") {
    // Yahoo không gửi header CORS nên fetch trực tiếp từ trình duyệt sẽ bị chặn;
    // đi qua proxy.cors.dev (miễn phí, không cần key, ~600 req/phút/IP).
    // range 5d cho M5/M15/M30 (đủ ~120 nến), 1mo cho H1/H4.
    const range = TF_MINUTES[interval] <= 30 ? "5d" : "1mo";
    const yahooInterval = YAHOO_INTERVAL[interval];
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSymbol)}?range=${range}&interval=${yahooInterval}`;
    const json = await fetchJson(CORS_PROXY + url);
    const result = json && json.chart && json.chart.result && json.chart.result[0];
    if (!result || !Array.isArray(result.timestamp)) {
      throw new Error(`Yahoo không trả dữ liệu ${yahooSymbol} khung ${interval}: ${json && json.chart && json.chart.error ? json.chart.error.description : "rỗng"}`);
    }
    const q = result.indicators.quote[0];
    let candles = result.timestamp.map((ts, i) => ({
      openTime: ts * 1000,
      open: q.open[i], high: q.high[i], low: q.low[i], close: q.close[i],
      volume: q.volume[i] || 0,
      closeTime: ts * 1000 + TF_MINUTES[interval] * 60000 - 1
    })).filter(c => c.close != null && !Number.isNaN(c.close));
    if (interval === "4h") candles = resampleCandles(candles, 4);
    if (!candles.length) throw new Error(`Yahoo không có nến đóng ${yahooSymbol} khung ${interval}`);
    return candles.slice(-limit);
  }

  if (provider === "twelve") {
    if (!TWELVE_API_KEY) throw new Error("Provider Twelve Data cần API key — điền TWELVE_API_KEY ở đầu app.js");
    const url = `https://api.twelvedata.com/time_series?symbol=${encodeURIComponent("XAU/USD")}&interval=${TWELVE_INTERVAL[interval]}&outputsize=${limit}&apikey=${TWELVE_API_KEY}`;
    const json = await fetchJson(url);
    if (!json || !Array.isArray(json.values)) {
      throw new Error(`Twelve Data lỗi khung ${interval}: ${(json && (json.message || json.status)) || "rỗng"}`);
    }
    // Twelve trả mới -> cũ, đảo lại thành cũ -> mới.
    return json.values.slice().reverse().map(v => {
      const openTime = new Date(v.datetime).getTime();
      return {
        openTime, open: parseFloat(v.open), high: parseFloat(v.high),
        low: parseFloat(v.low), close: parseFloat(v.close),
        volume: parseFloat(v.volume) || 0,
        closeTime: openTime + TF_MINUTES[interval] * 60000 - 1
      };
    });
  }

  throw new Error(`Provider giá không hỗ trợ: ${provider}`);
}

function computeMetrics(series, idx, period) {
  const cur = series[idx];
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

  // Dấu hiệu sớm (v2.3): nến trước còn dưới EMA20, nến này đã lấy lại EMA20,
  // và taker nến hiện tại đang tăng so với nến trước.
  const prevRow = idx > 0 ? series[idx - 1] : null;
  const prevBelowEma = !!(prevRow && prevRow.price > 0 && prevRow.ema20 > 0 && prevRow.price < prevRow.ema20);
  const reclaimedEma = prevBelowEma && cur.price >= cur.ema20;
  const takerRising = !!(prevRow && cur.takerRatio > prevRow.takerRatio);

  return {
    period,
    hasPrice,
    hasOI,
    price: cur.price,
    ema20: cur.ema20,
    priceChange3,
    oiChange3,
    reclaimedEma,
    takerRising,
    takerRatio: cur.takerRatio,
    takerAvg3,
    topLongPct: cur.topLongPct,
    topDelta: cur.topLongPct - topMean,
    topChange3: cur.topLongPct - prev3.topLongPct,
    retailLongPct: cur.retailLongPct,
    retailChange3: cur.retailLongPct - prev3.retailLongPct
  };
}

async function fetchOrderFlow(period, limit = SCORE_WINDOW, symbolKey = activeSymbol) {
  const sym = SYMBOLS[symbolKey] || SYMBOLS.XAU;
  // Provider của MÃ (DXY = yahoo) thắng provider toàn cục; XAU/BTC = binance.
  const priceProvider = sym.provider;
  const provider = PROVIDERS[priceProvider] || PROVIDERS.binance;
  const binanceSymbol = sym.binanceSymbol || SYMBOL;
  const tfMs = TF_MINUTES[period] * 60000;
  const now = Date.now();

  const klines = await fetchKlines(priceProvider, period, EMA_WARMUP_CANDLES, sym.yahooSymbol || "GC=F", binanceSymbol);

  // Order flow CHỈ có ở Binance futures. Provider khác: mảng rỗng -> hasOI=false,
  // taker/top/retail về mặc định trung tính, scoring chỉ còn giá + EMA.
  let oiHist = [], liveOiData = null, taker = [], topPos = [], retailAcc = [];
  if (provider.hasOrderFlow) {
    [oiHist, liveOiData, taker, topPos, retailAcc] = await Promise.all([
      fetchJsonSafe(`${FAPI_BASE}/futures/data/openInterestHist?symbol=${binanceSymbol}&period=${period}&limit=${limit}`, []),
      fetchJsonSafe(`${FAPI_BASE}/fapi/v1/openInterest?symbol=${binanceSymbol}`, null),
      fetchJsonSafe(`${FAPI_BASE}/futures/data/takerlongshortRatio?symbol=${binanceSymbol}&period=${period}&limit=${limit}`, []),
      fetchJsonSafe(`${FAPI_BASE}/futures/data/topLongShortPositionRatio?symbol=${binanceSymbol}&period=${period}&limit=${limit}`, []),
      fetchJsonSafe(`${FAPI_BASE}/futures/data/globalLongShortAccountRatio?symbol=${binanceSymbol}&period=${period}&limit=${limit}`, [])
    ]);
  }

  // 1. EMA20 trên toàn bộ nến warm-up (120 nến). Với k = 2/21 ≈ 0.095, sau 120
  //    nến trọng số của giá trị khởi tạo chỉ còn (1-k)^120 ≈ 0.000008 — EMA đã ổn định.
  //    v1 chỉ lấy 34 nến và chấm từ nến thứ 11, lúc đó seed còn chiếm ~37% EMA.
  const closes = klines.map(k => k.close);
  const ema20Arr = calcEMA(closes, 20);

  // 2. TÁCH nến đã đóng và nến đang chạy. Chỉ nến đã đóng mới được chấm điểm.
  const closedIdx = [];
  let liveKline = null;
  klines.forEach((k, i) => {
    if (k.closeTime < now) closedIdx.push(i);
    else liveKline = { kline: k, ema20: ema20Arr[i] };
  });
  const scoredIdx = closedIdx.slice(-limit);

  const buildRow = (k, ema20) => {
    const ts = k.openTime;
    const takerItem = provider.hasOrderFlow ? taker.find(t => Number(t.timestamp) === ts) : null;
    let buyVol, sellVol, takerRatio;
    if (takerItem) {
      buyVol = parseFloat(takerItem.buyVol);
      sellVol = parseFloat(takerItem.sellVol);
      takerRatio = parseFloat(takerItem.buySellRatio);
    } else if (provider.hasOrderFlow) {
      // Không có taker bucket khớp giờ: ước lượng từ volume nến (như v1) —
      // k[9] của Binance là taker-buy volume của chính nến đó.
      buyVol = k.takerBuyVol || 0;
      sellVol = Math.max(0, k.volume - buyVol);
      takerRatio = sellVol > 0 ? buyVol / sellVol : (buyVol > 0 ? 2.0 : 1.0);
    } else {
      takerRatio = 1.0; buyVol = 0; sellVol = 0;
    }
    const totalVol = buyVol + sellVol;
    const buyPct = totalVol > 0 ? (buyVol / totalVol) * 100 : 50;

    // Giới hạn tuổi: ratio/OI lệch quá 1.5 khung + 5 phút thì coi như không có.
    const maxAge = tfMs * 1.5 + 300000;
    const topItem = alignByTimestamp(topPos, ts, maxAge);
    const retailItem = alignByTimestamp(retailAcc, ts, maxAge);

    const oiExact = oiHist.find(o => Number(o.timestamp) === ts);
    let oi = 0;
    if (oiExact) {
      oi = parseFloat(oiExact.sumOpenInterest);
    } else {
      const oiFallback = alignByTimestamp(oiHist, ts, maxAge);
      oi = oiFallback ? parseFloat(oiFallback.sumOpenInterest) : 0;
    }

    return {
      timestamp: ts,
      isLive: false,
      takerRatio,
      buyPct,
      sellPct: 100 - buyPct,
      topLongPct: topItem ? parseFloat(topItem.longAccount) * 100 : 50,
      retailLongPct: retailItem ? parseFloat(retailItem.longAccount) * 100 : 50,
      oi,
      price: k.close,
      ema20
    };
  };

  const series = scoredIdx.map(i => buildRow(klines[i], ema20Arr[i]));

  const rows = series.map((cur, idx) => ({
    ...cur,
    ...(() => {
      const m = computeMetrics(series, idx, period);
      return { takerAvg3: m.takerAvg3, priceChange3: m.priceChange3, oiChange3: m.oiChange3, topDelta: m.topDelta, bias: classifyBias(m) };
    })()
  }));

  // 3. Nến đang chạy: chỉ tính bias TẠM THỜI để hiển thị, không chấm vào kết luận.
  let liveCandle = null;
  if (liveKline && rows.length >= 4) {
    const liveRow = { ...buildRow(liveKline.kline, liveKline.ema20), isLive: true, price: liveKline.kline.close };
    const probeSeries = [...series.slice(-4), liveRow];
    const m = computeMetrics(probeSeries, probeSeries.length - 1, period);
    liveCandle = {
      timestamp: liveKline.kline.openTime,
      price: liveKline.kline.close,
      ema20: liveKline.ema20,
      takerRatio: liveRow.takerRatio,
      buyPct: liveRow.buyPct,
      sellPct: liveRow.sellPct,
      provisionalBias: classifyBias(m),
      closesAt: liveKline.kline.closeTime
    };
  }

  // 4. Độ tươi dữ liệu.
  const lastClosedTs = rows.length ? rows[rows.length - 1].timestamp : null;
  const candleAgeMin = lastClosedTs != null ? (now - (lastClosedTs + tfMs)) / 60000 : null;
  const ratioTs = [...taker, ...topPos, ...retailAcc].map(x => Number(x.timestamp)).filter(Boolean);
  const orderFlowAgeMin = ratioTs.length ? (now - Math.max(...ratioTs)) / 60000 : null;
  const candleStale = candleAgeMin != null && candleAgeMin > TF_MINUTES[period] * 1.5 + 2;
  const orderFlowStale = provider.hasOrderFlow && orderFlowAgeMin != null && orderFlowAgeMin > 15;
  const liveOi = liveOiData && liveOiData.openInterest ? parseFloat(liveOiData.openInterest) : null;

  // v2.5 — Range 2 nến + ATR(14) + SL gợi ý, tính từ toàn bộ nến ĐÃ ĐÓNG đã
  // lấy về (120 nến warm-up), không thêm request. Chỉ hiển thị, không chấm điểm.
  const closedKlines = closedIdx.map(i => klines[i]);
  const rangeSL = computeRangeSL(closedKlines);

  return {
    symbolKey,
    latest: rows[rows.length - 1],
    history: rows.slice(-5).reverse(),
    liveCandle,
    liveOi,
    rangeSL,
    provider: priceProvider,
    providerLabel: provider.hasOrderFlow ? `Binance ${binanceSymbol}` : provider.label,
    freshness: {
      candleAgeMin: candleAgeMin != null ? Math.round(candleAgeMin * 10) / 10 : null,
      orderFlowAgeMin: orderFlowAgeMin != null ? Math.round(orderFlowAgeMin * 10) / 10 : null,
      stale: candleStale || orderFlowStale,
      candleStale,
      orderFlowStale
    }
  };
}

// --- SCORING ENGINE V2 (PRICE + OI + DELTA ORDER FLOW) ---
// Giữ nguyên logic v1, chỉ thêm ngưỡng cho M5/M15 (xem PRICE_MOVE_THRESH).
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

  // v2.3 — BULL SỚM: score chưa đủ 2.0 để thành BULL, nhưng 4 điều kiện sớm
  // cùng lúc: (1) trên EMA20, vừa lấy lại EMA hoặc giá/taker đang tăng,
  // (2) taker nến hiện tại >= 1.05 hoặc TB3 gần ngưỡng mua (>= 0.98),
  // (3) cá mập không còn xả (topDelta/topChange3 >= -0.5),
  // (4) OI không thanh lý long (oiChange3 > -0.8 khi có OI) và retail < 62%.
  // Thiếu 1 điều kiện -> vẫn SIDEWAY. Đặc biệt: giá dưới EMA20, hoặc OI
  // thanh lý long như H4 16:12 ngày 07/12 (OI -4.9%), sẽ KHÔNG bao giờ ra
  // EARLY_BULL dù taker TB3 còn cao — đó là cái bẫy đã gặp trong case đó.
  const earlyTrigger = m.reclaimedEma || m.priceChange3 > 0 || m.takerRising;
  const earlyTaker = m.takerRatio >= 1.05 || m.takerAvg3 >= 0.98;
  const earlyTopOk = (m.topDelta ?? 0) >= -0.5 && (m.topChange3 ?? 0) >= -0.5;
  const earlyOiOk = !m.hasOI || m.oiChange3 > -0.8;
  const earlyRetailOk = (m.retailLongPct ?? 50) < 62;
  if (score >= 0.5 && score < 2.0 && !belowEma && earlyTrigger && earlyTaker && earlyTopOk && earlyOiOk && earlyRetailOk && m.priceChange3 > -thresh * 0.5) {
    const earlyNotes = [];
    if (m.reclaimedEma) earlyNotes.push("Vừa lấy lại EMA20");
    if (m.takerRatio >= 1.05) earlyNotes.push(`Taker nến hiện tại ${m.takerRatio.toFixed(2)}`);
    if (m.hasOI && m.oiChange3 >= 0.8) earlyNotes.push(`Long mới mở (OI +${m.oiChange3.toFixed(1)}%)`);
    if (m.topDelta >= 0) earlyNotes.push(`Cá mập giữ Long (+${m.topDelta.toFixed(1)}%)`);
    return {
      verdict: "EARLY_BULL",
      shortLabel: "BULL SỚM",
      cssClass: "bull-early",
      reason: `BULL SỚM — chờ xác nhận, chưa phải BULL (Score ${score.toFixed(1)}): ${detail}${earlyNotes.length ? " | " + earlyNotes.join(" | ") : ""}. Cần thêm: nến đóng lại trên EMA20 + M15/H1 đồng thuận.`
    };
  }

  return {
    verdict: "SIDEWAY",
    shortLabel: "SIDEWAY",
    cssClass: "neutral",
    reason: `Giằng co / Nhiễu tín hiệu (Score ${score.toFixed(1)}): ${detail}.`
  };
}

// --- v2.4: CẢNH BÁO NẾN ĐANG CHẠY + CỜ DÒNG TIỀN H4 (chỉ hiển thị) ---
// Hai hàm thuần, không đổi verdict/score đã chấm từ nến đóng.
// runningCandleWarning(bias, liveCandle): trả về chuỗi cảnh báo hoặc null.
//   - BULL (BULLISH / STRONG_BULL / EARLY_BULL) mà nến đang chạy dưới EMA20
//     hoặc taker 1 nến < 1.0 (phe bán đang chủ động trong nến hiện tại).
//   - BEAR (BEARISH / STRONG_BEAR) mà nến đang chạy trên EMA20 hoặc taker
//     1 nến > 1.0. Ngưỡng taker 1.0 = mua/bán cân bằng trong chính nến đó,
//     khác takerAvg3 (trung bình 3 nến đóng) mà verdict đang dùng.
//   - SIDEWAY và các verdict cảnh báo đặc biệt (SELL_ABSORB, FALL_KNIFE,
//     BULL_TRAP, BEAR_TRAP) không thêm cảnh báo này — chúng đã là cảnh báo.
// h4FlowFlag(latest): cờ OI của khung H4, dùng ngưỡng 0.8% như trong scoring
//   (oiChange3 <= -0.8% = thanh lý long, >= +0.8% = long mới mở).
function runningCandleWarning(bias, liveCandle) {
  if (!bias || !liveCandle || liveCandle.price == null || liveCandle.ema20 == null) return null;
  const verdict = bias.verdict;
  const isBull = verdict === "BULLISH" || verdict === "STRONG_BULL" || verdict === "EARLY_BULL";
  const isBear = verdict === "BEARISH" || verdict === "STRONG_BEAR";
  if (!isBull && !isBear) return null;
  const taker = liveCandle.takerRatio;
  if (isBull) {
    const belowEma = liveCandle.price < liveCandle.ema20;
    const takerSelling = taker != null && taker < 1.0;
    if (!belowEma && !takerSelling) return null;
    const causes = [];
    if (belowEma) causes.push(`giá đang chạy $${liveCandle.price.toFixed(2)} dưới EMA20 $${liveCandle.ema20.toFixed(2)}`);
    if (takerSelling) causes.push(`taker nến đang chạy ${taker.toFixed(2)} (bán chủ động)`);
    return `⚠ Nến đang chạy ngược BULL — ${causes.join(" + ")} — chờ đóng nến.`;
  }
  const aboveEma = liveCandle.price > liveCandle.ema20;
  const takerBuying = taker != null && taker > 1.0;
  if (!aboveEma && !takerBuying) return null;
  const causes = [];
  if (aboveEma) causes.push(`giá đang chạy $${liveCandle.price.toFixed(2)} trên EMA20 $${liveCandle.ema20.toFixed(2)}`);
  if (takerBuying) causes.push(`taker nến đang chạy ${taker.toFixed(2)} (mua chủ động)`);
  return `⚠ Nến đang chạy ngược BEAR — ${causes.join(" + ")} — chờ đóng nến.`;
}

function h4FlowFlag(latest) {
  if (!latest || latest.oiChange3 == null) return null;
  if (latest.oiChange3 <= -0.8) return `⚠ Thanh lý Long (OI ${latest.oiChange3.toFixed(1)}%)`;
  if (latest.oiChange3 >= 0.8) return `Long mới mở (OI +${latest.oiChange3.toFixed(1)}%)`;
  return null;
}

// --- v2.5: RANGE 2 NẾN + ATR(14) + SL GỢI Ý (hàm thuần, có test) ---
// ATR Wilder: true range = max(high−low, |high−prevClose|, |low−prevClose|),
// seed = trung bình 14 TR đầu, sau đó làm mịn Wilder. Cần ≥ 15 nến đóng.
function calcATR(candles, period = ATR_PERIOD) {
  if (!candles || candles.length < period + 1) return null;
  const tr = [];
  for (let i = 1; i < candles.length; i++) {
    const h = candles[i].high, l = candles[i].low, pc = candles[i - 1].close;
    tr.push(Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc)));
  }
  let atr = tr.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < tr.length; i++) atr = (atr * (period - 1) + tr[i]) / period;
  return atr;
}

// computeRangeSL(closed): closed = nến ĐÃ ĐÓNG, cũ -> mới, có high/low/close.
// Trả về null nếu < 2 nến đóng. SL Long/Short = null nếu chưa đủ nến tính ATR.
//   range1 = high−low nến đóng gần nhất; range2 = cao nhất−thấp nhất 2 nến.
//   slLong = low2 − 0.5×ATR; slShort = high2 + 0.5×ATR (cấu trúc + buffer).
//   Nếu SL cấu trúc cách giá đóng < 1×ATR (trong nhiễu, hoặc giá đã phá vỡ
//   đáy/đỉnh 2 nến) thì fallback = giá đóng ∓ 1.5×ATR, kèm cờ *Fallback = true.
function computeRangeSL(closed) {
  if (!closed || closed.length < 2) return null;
  const last = closed[closed.length - 1];
  const prev = closed[closed.length - 2];
  const range1 = last.high - last.low;
  const low2 = Math.min(last.low, prev.low);
  const high2 = Math.max(last.high, prev.high);
  const range2 = high2 - low2;
  const price = last.close;
  const atr = calcATR(closed, ATR_PERIOD);
  let slLong = null, slShort = null, longFallback = false, shortFallback = false;
  if (atr !== null && atr > 0) {
    slLong = low2 - RANGE_SL_BUFFER_ATR * atr;
    if (price - slLong < RANGE_SL_MIN_DIST_ATR * atr) {
      slLong = price - RANGE_SL_FALLBACK_ATR * atr;
      longFallback = true;
    }
    slShort = high2 + RANGE_SL_BUFFER_ATR * atr;
    if (slShort - price < RANGE_SL_MIN_DIST_ATR * atr) {
      slShort = price + RANGE_SL_FALLBACK_ATR * atr;
      shortFallback = true;
    }
  }
  return { price, range1, range2, atr, low2, high2, slLong, slShort, longFallback, shortFallback };
}

// --- TRADINGVIEW TECHNICAL ANALYSIS WIDGET ---
// Widget vẫn dùng OANDA:XAUUSD (spot). Lưu ý: khi provider giá là Binance XAUTUSDT
// hoặc Yahoo GC=F, giá hiển thị ở widget có thể lệch vài USD so với giá chấm điểm
// (basis futures/spot + premium token vàng). Đó là lệch nguồn, không phải lỗi widget.
function renderTradingViewWidget(interval, symbolKey = activeSymbol) {
  const sym = SYMBOLS[symbolKey] || SYMBOLS.XAU;
  const tvSymEl = document.getElementById("tv-symbol-label");
  if (tvSymEl) tvSymEl.textContent = sym.tvSymbol;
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
    interval: interval, // TradingView chấp nhận "5m", "15m", "30m", "1h", "4h"
    width: "100%",
    isTransparent: true,
    height: 360,
    symbol: sym.tvSymbol,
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
    case "EARLY_BULL":  return "▲ BULL SỚM (CHỜ XÁC NHẬN)";
    default:            return "◆ SIDEWAY (GIẰNG CO)";
  }
}

function renderActiveView() {
  const data = cache[`${activeSymbol}:${activeTf}`];
  if (!data) return;

  const { latest, history } = data;
  const tfName = TF_LABELS[activeTf];
  const sym = SYMBOLS[activeSymbol] || SYMBOLS.XAU;

  document.getElementById("price-label").textContent = sym.priceLabel;
  if (livePrice !== null) {
    document.getElementById("live-price").textContent = `${sym.pricePrefix}${livePrice.toFixed(sym.decimals)}`;
  }

  document.getElementById("active-tf-label").textContent = tfName;
  document.getElementById("tv-tf-label").textContent = tfName;
  document.getElementById("table-tf-label").textContent = tfName;

  // Verdict badge — CHỈ từ nến đã đóng.
  const badge = document.getElementById("verdict-badge");
  badge.textContent = getBadgeText(latest.bias.verdict);
  badge.className = `verdict-badge ${latest.bias.cssClass}`;
  let reason = latest.bias.reason;
  if (data.liveCandle) {
    reason += ` Nến đang chạy $${data.liveCandle.price.toFixed(2)} — tạm thời ${data.liveCandle.provisionalBias.shortLabel}, chưa đóng nến nên chưa tính vào kết luận.`;
  }
  if (!PROVIDERS[data.provider].hasOrderFlow) {
    reason += ` Nguồn giá ${data.providerLabel} không có order flow — chỉ chấm theo giá + EMA.`;
  }
  // v2.4 — Cảnh báo nến đang chạy ngược verdict (chỉ hiển thị, không đổi badge).
  const runWarn = runningCandleWarning(latest.bias, data.liveCandle);
  if (runWarn) reason += ` • ${runWarn}`;
  // v2.4 — Cờ dòng tiền H4 cạnh verdict H4 (tránh lặp lại nếu reason đã có).
  if (activeTf === "4h") {
    const flag = h4FlowFlag(latest);
    if (flag && !reason.includes(flag.replace("⚠ ", ""))) reason += ` • ${flag}`;
  }
  // v2.3 — Ghi chú đa khung cho BULL SỚM: khung lớn đang bán thì BULL SỚM
  // ở khung nhỏ không đủ tin. Chỉ là ghi chú, không đổi verdict đã chấm.
  if (latest.bias.verdict === "EARLY_BULL") {
    const h1 = cache[`${activeSymbol}:1h`];
    const h4 = cache[`${activeSymbol}:4h`];
    const bigBear = [h1, h4].some(d => d && d.latest && d.latest.bias && d.latest.bias.cssClass === "bear");
    const h4Liquidating = !!(h4 && h4.latest && /Thanh lý Long/.test(h4.latest.bias.reason || ""));
    if (bigBear || h4Liquidating) {
      reason += " • Cảnh báo: H1/H4 đang bán / thanh lý long, BULL SỚM chưa đồng thuận đa khung — chờ H1/H4 quay lại đã.";
    } else {
      reason += " • Đa khung: H1/H4 không bán, đủ điều kiện chờ xác nhận ở khung này.";
    }
  }
  document.getElementById("verdict-reason").textContent = reason;

  // Buy / Sell Ratio Bar (với provider không có order flow, buyPct = 50 trung tính)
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

  // Card 4 (v2.5): Range 2 nến + ATR(14) + SL gợi ý — chỉ ở M30/H1/H4.
  // SL tính từ giá đóng nến gần nhất (không dùng nến đang chạy). Chỉ hiển thị.
  const rangeEl = document.getElementById("metric-range");
  const rangeStatus = document.getElementById("metric-range-status");
  if (rangeEl && rangeStatus) {
    const p = sym.pricePrefix;
    const r = data.rangeSL;
    if (!RANGE_SL_TFS.includes(activeTf)) {
      rangeEl.textContent = "---";
      rangeStatus.textContent = "SL gợi ý chỉ tính ở M30 / H1 / H4 — khung nhỏ chỉ canh điểm vào.";
      rangeStatus.className = "ind-status text-muted";
    } else if (!r) {
      rangeEl.textContent = "---";
      rangeStatus.textContent = "Chưa đủ nến đóng để tính range.";
      rangeStatus.className = "ind-status text-muted";
    } else if (r.slLong == null || r.slShort == null) {
      rangeEl.textContent = `Range 1 nến ${p}${r.range1.toFixed(2)} • 2 nến ${p}${r.range2.toFixed(2)}`;
      rangeStatus.textContent = "Chưa đủ nến tính ATR(14) nên chưa có SL gợi ý.";
      rangeStatus.className = "ind-status text-muted";
    } else {
      const dLong = r.price - r.slLong;
      const dShort = r.slShort - r.price;
      rangeEl.textContent = `SL Long ${p}${r.slLong.toFixed(2)} • SL Short ${p}${r.slShort.toFixed(2)}`;
      const warns = [];
      if (r.longFallback) warns.push("Long dùng 1.5×ATR");
      if (r.shortFallback) warns.push("Short dùng 1.5×ATR");
      rangeStatus.textContent =
        `Range 1 nến ${p}${r.range1.toFixed(2)} • 2 nến ${p}${r.range2.toFixed(2)} • ATR(14) ${p}${r.atr.toFixed(2)} • cách giá ${p}${dLong.toFixed(2)} / ${p}${dShort.toFixed(2)}`
        + (warns.length ? ` • ⚠ SL cấu trúc quá sát giá — ${warns.join(" + ")} (trong nhiễu).` : "");
      rangeStatus.className = warns.length ? "ind-status text-bear" : "ind-status text-muted";
    }
  }

  // History Table — chỉ nến đã đóng, không còn tag LIVE.
  const tbody = document.getElementById("history-tbody");
  tbody.innerHTML = history.map(row => `
    <tr>
      <td>${formatTimeVN(row.timestamp)}</td>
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
    const data = cache[`${activeSymbol}:${tf}`];
    if (!el || !data) return;
    el.textContent = data.latest.bias.shortLabel;
    el.className = `tag ${data.latest.bias.cssClass}`;
    // v2.4 — dấu ⚠ cạnh verdict từng khung khi nến đang chạy ngược verdict,
    // và cờ dòng tiền H4 cạnh verdict H4. Chỉ hiển thị (title), không đổi verdict.
    const notes = [];
    const warn = runningCandleWarning(data.latest.bias, data.liveCandle);
    if (warn) notes.push(warn);
    if (tf === "4h") {
      const flag = h4FlowFlag(data.latest);
      if (flag) notes.push(flag);
    }
    if (notes.length) {
      el.textContent += " ⚠";
      el.title = notes.join(" | ");
    } else {
      el.title = "";
    }
  });
}

// --- v2.6: ĐẾM NGƯỢC ĐÓNG NẾN TỪNG KHUNG (MTF) ---
// Nến Binance đóng theo biên UTC: M5 mỗi 5 phút, M15 mỗi 15, M30 mỗi 30,
// H1 đầu giờ, H4 lúc 00/04/08/12/16/20 UTC. Đếm ngược tính từ đồng hồ máy
// người xem (giờ UTC), không cần gọi API — chỉ hiển thị, không đổi verdict
// hay điểm số. `now` là tham số để test được; trình duyệt gọi không truyền.
function msToCandleClose(tf, now = new Date()) {
  const mins = TF_MINUTES[tf];
  if (!mins) return null;
  const epochMin = now.getUTCHours() * 60 + now.getUTCMinutes();
  const remainMin = mins - (epochMin % mins);
  return remainMin * 60000 - now.getUTCSeconds() * 1000 - now.getUTCMilliseconds();
}
function formatCountdown(ms) {
  if (ms == null || ms < 0) return "--:--";
  const totalSec = Math.ceil(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const mm = String(m).padStart(2, "0"), ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}
function updateCountdowns() {
  TIMEFRAMES.forEach(tf => {
    const el = document.getElementById(`cd-${tf}`);
    if (el) el.textContent = formatCountdown(msToCandleClose(tf));
  });
}

// --- MAIN LOOP ---
async function updateAll() {
  const errEl = document.getElementById("error-banner");
  errEl.classList.add("hidden");

  try {
    const sym = SYMBOLS[activeSymbol] || SYMBOLS.XAU;
    const provider = PROVIDERS[sym.provider] || PROVIDERS.binance;
    const tfResults = await Promise.all(
      TIMEFRAMES.map(async tf => [tf, await fetchOrderFlow(tf, SCORE_WINDOW, activeSymbol)])
    );

    // Giá live: Binance lấy từ ticker; provider khác lấy từ nến đang chạy / nến đóng gần nhất.
    if (provider.hasOrderFlow) {
      const priceData = await fetchJson(`${FAPI_BASE}/fapi/v1/ticker/price?symbol=${sym.binanceSymbol}`);
      livePrice = parseFloat(priceData.price);
    } else {
      const d = tfResults.find(([tf]) => tf === activeTf);
      if (d && d[1].liveCandle) livePrice = d[1].liveCandle.price;
      else if (d) livePrice = d[1].latest.price;
    }

    tfResults.forEach(([tf, data]) => {
      cache[`${activeSymbol}:${tf}`] = data;
    });

    renderMTF();
    renderActiveView();

    // Độ tươi dữ liệu của khung đang xem.
    const f = cache[`${activeSymbol}:${activeTf}`] ? cache[`${activeSymbol}:${activeTf}`].freshness : null;
    const staleNote = f && f.stale ? " • DỮ LIỆU CŨ" : "";
    const ageNote = f && f.candleAgeMin != null
      ? ` • Nến ${TF_LABELS[activeTf]} đóng gần nhất cách đây ${f.candleAgeMin} phút`
      : "";
    const ofNote = f && f.orderFlowAgeMin != null
      ? ` • Order flow mới nhất cách đây ${f.orderFlowAgeMin} phút`
      : "";
    document.getElementById("last-updated").textContent =
      `Cập nhật lúc ${new Date().toLocaleTimeString("vi-VN")} • ${sym.label} • Nguồn ${cache[`${activeSymbol}:${activeTf}`].providerLabel}${ageNote}${ofNote}${staleNote}`;
  } catch (err) {
    console.error(err);
    errEl.textContent = `Lỗi lấy dữ liệu Order Flow: ${err.message}. Kiểm tra mạng hoặc thử lại.`;
    errEl.classList.remove("hidden");
  }
}

// Thêm nút M5/M15 và ô MTF tương ứng nếu index.html chưa có (giữ file HTML gốc nguyên).
function ensureTfUI() {
  // Sắp xếp lại nút khung theo đúng thứ tự TIMEFRAMES (M5, M15, M30, H1, H4).
  // appendChild() trên nút đã có sẽ DI CHUYỂN nút đó về cuối, nên lặp theo
  // TIMEFRAMES sẽ xếp đúng thứ tự — khác với v2.0 chỉ append nút mới vào cuối.
  const group = document.getElementById("tf-buttons");
  if (group) {
    TIMEFRAMES.forEach(tf => {
      let btn = group.querySelector(`[data-tf="${tf}"]`);
      if (!btn) {
        btn = document.createElement("button");
        btn.className = "tf-btn";
        btn.dataset.tf = tf;
        btn.textContent = TF_LABELS[tf];
      }
      btn.classList.toggle("active", tf === activeTf);
      group.appendChild(btn);
    });
  }
  const mtfGrid = document.querySelector(".mtf-grid");
  if (mtfGrid) {
    TIMEFRAMES.forEach(tf => {
      let item = document.getElementById(`mtf-${tf}`)?.closest(".mtf-item");
      if (!item) {
        item = document.createElement("div");
        item.className = "mtf-item";
        item.innerHTML = `<span>${TF_LABELS[tf]}</span><strong id="mtf-${tf}" class="tag neutral">---</strong><span class="mtf-countdown" id="cd-${tf}">--:--</span>`;
      }
      mtfGrid.appendChild(item);
    });
  }
}

// --- TƯƠNG QUAN XAU–DXY (nút Check, chạy khi bấm, không tự chạy) ---
// Đo bằng hệ số Pearson trên log-return của 100 nến H1 ĐÃ ĐÓNG gần nhất.
// Vì sao H1/100 nến: tương quan trên M5/M15 rất nhiễu (vài giờ), còn quy luật
// nghịch DXY–Vàng trong bài của user là quy luật chu kỳ dài (tháng/năm), nên
// H1/100 nến (~4 ngày) là điểm cân bằng: đủ dài để thấy xu hướng, đủ ngắn để
// phản ánh nhịp hiện tại. Đây là ĐO LƯỜNG, không phải tín hiệu mua/bán.
const CORR_WINDOW = 100;      // số nến H1 đóng dùng để tính
const CORR_TF = "1h";
function pearson(xs, ys) {
  const n = Math.min(xs.length, ys.length);
  if (n < 10) return null;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx, dy = ys[i] - my;
    sxy += dx * dy; sxx += dx * dx; syy += dy * dy;
  }
  if (sxx === 0 || syy === 0) return null;
  return sxy / Math.sqrt(sxx * syy);
}
function classifyCorrelation(r) {
  if (r === null) return { label: "KHÔNG TÍNH ĐƯỢC", cssClass: "neutral" };
  if (r <= -0.7) return { label: "NGHỊCH MẠNH", cssClass: "bear" };
  if (r <= -0.3) return { label: "NGHỊCH VỪA", cssClass: "bear" };
  if (r < 0.3) return { label: "YẾU / KHÔNG RÕ", cssClass: "neutral" };
  if (r < 0.7) return { label: "THUẬN VỪA", cssClass: "bull" };
  return { label: "THUẬN MẠNH", cssClass: "bull" };
}
function trendSummary(candles) {
  // candles: nến đóng cũ -> mới. Trả về % đổi 3 nến + vị trí so với EMA20.
  if (!candles || candles.length < 25) return null;
  const closes = candles.map(c => c.close);
  const ema = calcEMA(closes, 20);
  const last = closes[closes.length - 1];
  const prev3 = closes[closes.length - 4];
  return {
    price: last,
    change3Pct: ((last - prev3) / prev3) * 100,
    vsEmaPct: ((last - ema[ema.length - 1]) / ema[ema.length - 1]) * 100,
    aboveEma: last > ema[ema.length - 1]
  };
}
async function checkCorrelation() {
  const el = document.getElementById("corr-result");
  const btn = document.getElementById("corr-btn");
  el.textContent = "Đang lấy 100 nến H1 của XAU (Binance) và DXY (Yahoo)...";
  el.className = "corr-result";
  btn.disabled = true;
  try {
    const [xauK, dxyK] = await Promise.all([
      fetchKlines("binance", CORR_TF, EMA_WARMUP_CANDLES),
      fetchKlines("yahoo", CORR_TF, EMA_WARMUP_CANDLES, "DX-Y.NYB")
    ]);
    const now = Date.now();
    const xauClosed = xauK.filter(k => k.closeTime < now).slice(-CORR_WINDOW);
    const dxyClosed = dxyK.filter(k => k.closeTime < now).slice(-CORR_WINDOW);
    const dxyByTime = new Map(dxyClosed.map(k => [k.openTime, k.close]));
    const pairs = xauClosed
      .filter(k => dxyByTime.has(k.openTime))
      .map(k => [k.close, dxyByTime.get(k.openTime)]);
    if (pairs.length < 30) throw new Error(`Chỉ khớp được ${pairs.length} nến chung XAU–DXY (cần ≥ 30). DXY Yahoo có thể thiếu dữ liệu H1.`);
    const xauRet = [], dxyRet = [];
    for (let i = 1; i < pairs.length; i++) {
      xauRet.push(Math.log(pairs[i][0] / pairs[i - 1][0]));
      dxyRet.push(Math.log(pairs[i][1] / pairs[i - 1][1]));
    }
    const r = pearson(xauRet, dxyRet);
    const cls = classifyCorrelation(r);
    // % nến 2 bên đi cùng chiều (dấu return giống nhau).
    let sameDir = 0;
    for (let i = 0; i < xauRet.length; i++) if (Math.sign(xauRet[i]) === Math.sign(dxyRet[i]) && xauRet[i] !== 0) sameDir++;
    const sameDirPct = (sameDir / xauRet.length) * 100;
    const xauT = trendSummary(xauClosed);
    const dxyT = trendSummary(dxyClosed);
    const fmt = (t, unit) => t
      ? `${unit}${t.price.toFixed(2)} • 3 nến ${t.change3Pct >= 0 ? "+" : ""}${t.change3Pct.toFixed(2)}% • ${t.aboveEma ? "trên" : "dưới"} EMA20 (${t.vsEmaPct >= 0 ? "+" : ""}${t.vsEmaPct.toFixed(2)}%)`
      : "không đủ nến";
    let verdict;
    if (r !== null && r <= -0.3 && xauT && dxyT && Math.sign(xauT.change3Pct) !== Math.sign(dxyT.change3Pct)) {
      verdict = "ĐỒNG THUẬN NGHỊCH: DXY và Vàng đang đi ngược nhau đúng quy luật bập bênh — bên mạnh lên, bên yếu đi.";
    } else if (r !== null && r >= 0.3) {
      verdict = "LỆCH PHA — CÙNG CHIỀU: DXY và Vàng đang đi cùng hướng. Thường gặp lúc hoảng loạn (cả 2 cùng là nơi trú ẩn) hoặc khi lực mua vàng của ngân hàng trung ương át quy luật USD. Đừng ép theo quy luật nghịch lúc này.";
    } else if (r !== null && Math.abs(r) < 0.3) {
      verdict = "KHÔNG RÕ XU HƯỚNG CHUNG: tương quan yếu — DXY không phải động lực chính của Vàng trong 100 nến H1 vừa qua.";
    } else {
      verdict = "Chưa đủ dữ kiện để kết luận.";
    }
    el.innerHTML = `<strong class="tag ${cls.cssClass}">r = ${r !== null ? r.toFixed(2) : "—"} • ${cls.label}</strong><br>`
      + `Khung H1 • ${pairs.length} nến đóng chung • ${sameDirPct.toFixed(0)}% nến đi cùng chiều.<br>`
      + `XAU: ${fmt(xauT, "$")}<br>DXY: ${fmt(dxyT, "")}<br>${verdict}`;
  } catch (err) {
    console.error(err);
    el.textContent = `Không check được tương quan: ${err.message}`;
  } finally {
    btn.disabled = false;
  }
}

// --- EXPORT CHO TEST (Node) ---
if (typeof module !== "undefined" && module.exports) {
  module.exports = { classifyBias, calcEMA, PRICE_MOVE_THRESH, computeMetrics, alignByTimestamp, pearson, classifyCorrelation, trendSummary, runningCandleWarning, h4FlowFlag, calcATR, computeRangeSL, msToCandleClose, formatCountdown };
}

// --- EVENTS + INIT (chỉ chạy trong trình duyệt) ---
if (typeof document !== "undefined") {
  ensureTfUI();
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

  // Chuyển mã XAU / BTC / DXY: cache giữ theo từng mã nên bấm qua lại không mất dữ liệu.
  document.getElementById("symbol-buttons").addEventListener("click", e => {
    const btn = e.target.closest(".symbol-btn");
    if (!btn) return;
    document.querySelectorAll(".symbol-btn").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    activeSymbol = btn.dataset.symbol;
    document.getElementById("verdict-badge").textContent = "ĐANG QUÉT...";
    document.getElementById("verdict-badge").className = "verdict-badge neutral";
    document.getElementById("live-price").textContent = "---.--";
    document.getElementById("last-updated").textContent = `Đang tải dữ liệu ${SYMBOLS[activeSymbol].label}...`;
    document.getElementById("subtitle").textContent =
      activeSymbol === "XAU" ? "Order Flow: Binance Futures XAUTUSDT • Consensus: TradingView OANDA:XAUUSD"
      : activeSymbol === "BTC" ? "Order Flow: Binance Futures BTCUSDT • Consensus: TradingView BINANCE:BTCUSDT"
      : "Giá: Yahoo DX-Y.NYB (chỉ giá + EMA, không có order flow) • Consensus: TradingView TVC:DXY";
    updateAll();
    renderTradingViewWidget(activeTf, activeSymbol);
  });

  document.getElementById("corr-btn").addEventListener("click", checkCorrelation);

  // Init
  updateAll();
  renderTradingViewWidget(activeTf);
  setInterval(updateAll, 60000);
  // v2.6: đếm ngược đóng nến chạy riêng mỗi giây (không chờ vòng updateAll 60s).
  updateCountdowns();
  setInterval(updateCountdowns, 1000);
}
