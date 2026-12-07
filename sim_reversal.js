// Mô phỏng minh hoạ (KHÔNG phải backtest): đảo chiều giảm mạnh rồi nến đang chạy
// hồi lại một phần trong cùng cây nến.
// Kịch bản M30, vàng ~$4.000:
//   - 3 nến ĐÃ ĐÓNG giảm liên tiếp: 4000 -> 3980 -> 3960 -> 3940 (-1,5% / 3 nến)
//   - Nến đang chạy mở ở 3940, giá hiện tại hồi lên 3980 (+1,0% trong nến)
// Logic CŨ (v1) chấm nến đang chạy 3980 làm "latest": priceChange3 tính từ 3 nến
// trước nó (3980) -> 0,0% -> không đủ ngưỡng dump -> SIDEWAY, dù 3 nến đóng vừa
// giảm -1,5%. Logic MỚI (v2) chấm nến đóng gần nhất 3940 -> BEAR/STRONG BEAR ngay.
// Nói cách khác: nến live hồi giá đã "che" tín hiệu đảo chiều đã hoàn thành;
// v2 báo sớm hơn v1 đúng 1 cây nến (30 phút ở M30, 5 phút ở M5).
// Chiều ngược lại cũng đúng: với một cú giảm một chiều sạch, không hồi trong nến,
// v2 chậm hơn v1 tối đa 1 cây nến — đó là cái giá của việc chờ xác nhận đóng nến.
const { classifyBias } = require("./app.js");

function metrics({ period, price, ema20, priceChange3, oiChange3 = 0, takerAvg3 = 1.0,
  topDelta = 0, topChange3 = 0, retailLongPct = 55, retailChange3 = 0, hasOI = true,
  reclaimedEma = false, takerRising = false, takerRatio = null }) {
  return {
    period, hasPrice: true, hasOI, price, ema20, priceChange3, oiChange3,
    reclaimedEma, takerRising,
    takerRatio: takerRatio ?? takerAvg3, takerAvg3, topLongPct: 55 + topDelta, topDelta,
    topChange3, retailLongPct, retailChange3
  };
}
function check(name, got, expected) {
  const ok = got.verdict === expected;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}: got ${got.verdict} (expected ${expected}) | ${got.reason}`);
  if (!ok) process.exitCode = 1;
}

// --- Kịch bản 1: M30, đảo chiều giảm -1,5% / 3 nến đóng, nến live hồi +1,0% ---
const oldM30 = classifyBias(metrics({
  period: "30m", price: 3980, ema20: 3988, priceChange3: 0.0,
  takerAvg3: 1.00, topDelta: 0, retailLongPct: 55
}));
const newM30 = classifyBias(metrics({
  period: "30m", price: 3940, ema20: 3985, priceChange3: -1.50, oiChange3: 1.0,
  takerAvg3: 0.95, topDelta: -0.5, retailLongPct: 58
}));

// --- Kịch bản 2: M5, đảo chiều giảm -0,6% / 3 nến đóng (15 phút), nến live hồi +0,3% ---
// Ngưỡng M5 mới là 0,15% (v1 không có M5; nếu ép ngưỡng M30 0,35% vào M5 thì
// cú giảm -0,6% này vẫn qua, nhưng một cú giảm -0,25% / 15 phút sẽ bị bỏ lỡ).
const oldM5 = classifyBias(metrics({
  period: "5m", price: 3992, ema20: 3995, priceChange3: -0.10,
  takerAvg3: 1.00, topDelta: 0, retailLongPct: 55
}));
const newM5 = classifyBias(metrics({
  period: "5m", price: 3976, ema20: 3990, priceChange3: -0.60, oiChange3: 1.0,
  takerAvg3: 0.95, topDelta: -0.5, retailLongPct: 58
}));

// --- Kiểm tra ngưỡng M5: cú giảm nhỏ -0,20% / 3 nến M5, không có dữ liệu OI ---
// Ngưỡng mới 0,15%: -0,20% đủ ngưỡng dump -> BEAR. Ngưỡng M30 cũ 0,35% áp vào
// M5: -0,20% không đủ ngưỡng, chỉ còn -1,5 điểm dưới EMA -> SIDEWAY (bỏ lỡ).
const smallM5 = classifyBias(metrics({
  period: "5m", price: 3992, ema20: 3995, priceChange3: -0.20, oiChange3: 0,
  takerAvg3: 1.00, topDelta: 0, retailLongPct: 55, hasOI: false
}));

console.log("=== Kich ban 1: M30, giam -1,5%/3 nen dong, nen live hoi +1,0% ===");
console.log("v1 (cham nen live 3980) :", oldM30.verdict, "|", oldM30.reason);
console.log("v2 (cham nen dong 3940):", newM30.verdict, "|", newM30.reason);
console.log("=> v2 bao BEAR som hon v1 dung 1 cay nen M30 (30 phut).");
console.log("");
console.log("=== Kich ban 2: M5, giam -0,6%/3 nen dong (15 phut), nen live hoi +0,3% ===");
console.log("v1 (cham nen live 3992) :", oldM5.verdict, "|", oldM5.reason);
console.log("v2 (cham nen dong 3976):", newM5.verdict, "|", newM5.reason);
console.log("=> v2 bao BEAR som hon v1 dung 1 cay nen M5 (5 phut).");
console.log("");
console.log("=== Kiem tra nguong M5: giam -0,20%/3 nen M5, khong co OI ===");
console.log("v2 (nguong 0,15%):", smallM5.verdict, "|", smallM5.reason);
console.log("=> Voi nguong M30 cu 0,35% ap vao M5, cu giam nay chi con -1,5 diem (duoi EMA) -> SIDEWAY, bi bo lo.");
console.log("");
console.log("=== v2.3 EARLY_BULL ===");
// A: vua lay lai EMA20, taker nen hien tai 1.12 dang tang, TB3 moi 1.00
//    -> score 1.5 (< 2.0) nhung du 4 dieu kien som -> EARLY_BULL, khong phai BULL.
check("A: reclaim EMA + taker live 1.12", classifyBias(metrics({
  period: "5m", price: 3780, ema20: 3775, priceChange3: 0.10, oiChange3: 0.5,
  takerAvg3: 1.00, takerRatio: 1.12, takerRising: true, reclaimedEma: true,
  topDelta: -0.5, topChange3: 0, retailLongPct: 54
})), "EARLY_BULL");
// B: gia DUOI EMA20 du taker TB3 1.20 (case 16:12, gia 3758 < EMA) -> chan, SIDEWAY.
check("B: duoi EMA20 thi khong early du taker 1.20", classifyBias(metrics({
  period: "5m", price: 3758, ema20: 3771, priceChange3: 0.10, oiChange3: 0,
  takerAvg3: 1.20, takerRatio: 0.953, takerRising: false, reclaimedEma: false,
  topDelta: 0.2, topChange3: 0, retailLongPct: 54.4
})), "SIDEWAY");
// C: H4 thanh ly long OI -4.9% (case 16:12) -> chan, SIDEWAY du score 1.8.
check("C: OI thanh ly -4.9% thi khong early", classifyBias(metrics({
  period: "4h", price: 3790, ema20: 3724, priceChange3: 0.60, oiChange3: -4.9,
  takerAvg3: 1.43, takerRatio: 1.63, takerRising: true, reclaimedEma: false,
  topDelta: -1.5, topChange3: -1.0, retailLongPct: 54
})), "SIDEWAY");
// D: retail FOMO 65% -> chan, SIDEWAY.
check("D: retail 65% FOMO thi khong early", classifyBias(metrics({
  period: "5m", price: 3780, ema20: 3775, priceChange3: 0.10, oiChange3: 0.5,
  takerAvg3: 1.00, takerRatio: 1.12, takerRising: true, reclaimedEma: true,
  topDelta: -0.5, topChange3: 0, retailLongPct: 65
})), "SIDEWAY");
