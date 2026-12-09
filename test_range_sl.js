// Test v2.5: computeRangeSL + calcATR (Node, không cần trình duyệt).
// Chạy: node test_range_sl.js  (exit 0 = tất cả PASS)
const { computeRangeSL, calcATR } = require("./app.js");
const fs = require("fs");

let pass = 0, fail = 0;
function check(name, cond, extra = "") {
  if (cond) { pass++; console.log(`PASS ${name}`); }
  else { fail++; process.exitCode = 1; console.log(`FAIL ${name} ${extra}`); }
}
function approx(a, b, tol = 0.01) { return a != null && b != null && Math.abs(a - b) <= tol; }

// --- Fixture: nến MT5 Exness thật, fetch 08/12 08:59 VN (file 1 tháng) ---
const d = JSON.parse(fs.readFileSync(process.env.HOME + "/workspace/vps-xau-price/xauusd_mt5_1m.json", "utf8"));
function resampleM30(m15) {
  const out = [];
  for (let i = 0; i < m15.length - 1; i += 2) {
    const a = m15[i], b = m15[i + 1];
    out.push({ time: a.time, open: a.open, high: Math.max(a.high, b.high),
               low: Math.min(a.low, b.low), close: b.close });
  }
  return out;
}
// Bỏ nến đang chạy ở cuối mỗi series (giống fetchOrderFlow: chỉ nến đã đóng).
const m30 = resampleM30(d.candles.M15).slice(0, -1);
const h1 = d.candles.H1.slice(0, -1);
const h4 = d.candles.H4.slice(0, -1);

const r30 = computeRangeSL(m30);
const rH1 = computeRangeSL(h1);
const rH4 = computeRangeSL(h4);

// M30: nến đóng cuối 08/12 01:00 UTC, đóng 3773.26, đáy 2 nến 3761.54, đỉnh 3790.58
check("M30 range1 = 28.16", approx(r30.range1, 28.16, 0.05), `got ${r30.range1}`);
check("M30 range2 = 29.04", approx(r30.range2, 29.04, 0.05), `got ${r30.range2}`);
check("M30 ATR(14) Wilder trong 10–15", r30.atr > 10 && r30.atr < 15, `got ${r30.atr}`);
check("M30 SL Long cấu trúc (không fallback)", r30.longFallback === false, `got ${r30.longFallback}`);
check("M30 SL Short cấu trúc (không fallback)", r30.shortFallback === false, `got ${r30.shortFallback}`);
check("M30 slLong = low2 - 0.5*ATR", approx(r30.slLong, r30.low2 - 0.5 * r30.atr), `got ${r30.slLong}`);
check("M30 slShort = high2 + 0.5*ATR", approx(r30.slShort, r30.high2 + 0.5 * r30.atr), `got ${r30.slShort}`);
check("M30 slLong cách giá >= 1 ATR", r30.price - r30.slLong >= r30.atr, `dist ${r30.price - r30.slLong}`);

// H1: đóng 3762.72, đáy 2 nến 3761.54 chỉ cách giá $1.18 -> Long PHẢI fallback 1.5xATR
check("H1 range1 = 22.22", approx(rH1.range1, 22.22, 0.05), `got ${rH1.range1}`);
check("H1 range2 = 33.99", approx(rH1.range2, 33.99, 0.05), `got ${rH1.range2}`);
check("H1 ATR(14) Wilder trong 15–22", rH1.atr > 15 && rH1.atr < 22, `got ${rH1.atr}`);
check("H1 SL Long FALLBACK (giá quá sát đáy 2 nến)", rH1.longFallback === true, `got ${rH1.longFallback}`);
check("H1 slLong fallback = giá - 1.5*ATR", approx(rH1.slLong, rH1.price - 1.5 * rH1.atr), `got ${rH1.slLong}`);
check("H1 SL Short cấu trúc", rH1.shortFallback === false, `got ${rH1.shortFallback}`);
check("H1 slShort = high2 + 0.5*ATR", approx(rH1.slShort, rH1.high2 + 0.5 * rH1.atr), `got ${rH1.slShort}`);

// H4: đóng 3778.06, đỉnh 2 nến 3795.54 chỉ cách giá $17.48 -> Short PHẢI fallback
check("H4 range1 = 26.83", approx(rH4.range1, 26.83, 0.05), `got ${rH4.range1}`);
check("H4 range2 = 48.24", approx(rH4.range2, 48.24, 0.05), `got ${rH4.range2}`);
check("H4 ATR(14) Wilder trong 38–50", rH4.atr > 38 && rH4.atr < 50, `got ${rH4.atr}`);
check("H4 SL Long cấu trúc", rH4.longFallback === false, `got ${rH4.longFallback}`);
check("H4 SL Short FALLBACK (đỉnh 2 nến quá sát giá)", rH4.shortFallback === true, `got ${rH4.shortFallback}`);
check("H4 slShort fallback = giá + 1.5*ATR", approx(rH4.slShort, rH4.price + 1.5 * rH4.atr), `got ${rH4.slShort}`);

// --- Edge cases tổng hợp ---
check("0 nến -> null", computeRangeSL([]) === null);
check("1 nến -> null", computeRangeSL([{ high: 100, low: 99, close: 99.5 }]) === null);
// Nến phẳng: ATR = 0 -> không có SL gợi ý (tránh chia/suy luận trên 0)
const flat = Array.from({ length: 20 }, () => ({ high: 100, low: 100, close: 100 }));
const rFlat = computeRangeSL(flat);
check("Nến phẳng: range = 0", rFlat.range1 === 0 && rFlat.range2 === 0);
check("Nến phẳng: ATR = 0", rFlat.atr === 0);
check("Nến phẳng: SL null", rFlat.slLong === null && rFlat.slShort === null);
// Giá phá xuống dưới đáy 2 nến -> Long fallback (mức cấu trúc đã vô hiệu)
const brk = [];
let p = 100;
for (let i = 0; i < 20; i++) { brk.push({ high: p + 1, low: p - 1, close: p }); p += 0.2; }
brk.push({ high: 104.5, low: 103.5, close: 104 }); // nến áp chót
brk.push({ high: 103, low: 102, close: 102.5 });   // nến cuối đóng DƯỚI đáy 2 nến (103.5)
const rBrk = computeRangeSL(brk);
check("Phá đáy 2 nến -> Long fallback", rBrk.longFallback === true, `got ${rBrk.longFallback}`);
check("Phá đáy 2 nến -> Short vẫn cấu trúc", rBrk.shortFallback === false, `got ${rBrk.shortFallback}`);
// ATR Wilder: 15 nến TR đều = 10 -> ATR = 10
const steady = [{ high: 110, low: 100, close: 105 }];
for (let i = 1; i < 16; i++) steady.push({ high: 110 + i, low: 100 + i, close: 105 + i });
check("calcATR nến đều TR=10 -> 10", approx(calcATR(steady, 14), 10), `got ${calcATR(steady, 14)}`);
check("calcATR < 15 nến -> null", calcATR(steady.slice(0, 10), 14) === null);

console.log(`\n${pass} PASS, ${fail} FAIL`);
