// Test v2.6: đếm ngược đóng nến MTF (Node, không cần trình duyệt).
// Chạy: node test_countdown.js  (exit 0 = tất cả PASS)
const { msToCandleClose, formatCountdown } = require("./app.js");

let pass = 0, fail = 0;
function check(name, cond, extra = "") {
  if (cond) { pass++; console.log(`PASS ${name}`); }
  else { fail++; process.exitCode = 1; console.log(`FAIL ${name} ${extra}`); }
}
const D = s => new Date(s); // ngày giờ UTC, VD "2026-12-11T10:02:30.000Z"

// --- formatCountdown ---
check("0ms -> 00:00", formatCountdown(0) === "00:00", `got ${formatCountdown(0)}`);
check("1000ms -> 00:01", formatCountdown(1000) === "00:01");
check("61000ms -> 01:01", formatCountdown(61000) === "01:01");
check("3599000ms -> 59:59", formatCountdown(3599000) === "59:59");
check("3600000ms -> 1:00:00", formatCountdown(3600000) === "1:00:00", `got ${formatCountdown(3600000)}`);
check("7199000ms -> 1:59:59", formatCountdown(7199000) === "1:59:59");
check("14399000ms -> 3:59:59", formatCountdown(14399000) === "3:59:59");
check("null -> --:--", formatCountdown(null) === "--:--");
check("âm -> --:--", formatCountdown(-5) === "--:--");
// Làm tròn lên: 1500ms còn 2 giây (nến đóng khi đồng hồ chạm 0, không sớm hơn)
check("1500ms -> 00:02 (làm tròn lên)", formatCountdown(1500) === "00:02");

// --- msToCandleClose: 10:02:30 UTC ---
// M5: biên 10:05 -> còn 2m30s = 150000ms
check("M5 10:02:30 -> 150000", msToCandleClose("5m", D("2026-12-11T10:02:30.000Z")) === 150000,
  `got ${msToCandleClose("5m", D("2026-12-11T10:02:30.000Z"))}`);
// M15: biên 10:15 -> còn 12m30s = 750000ms
check("M15 10:02:30 -> 750000", msToCandleClose("15m", D("2026-12-11T10:02:30.000Z")) === 750000);
// M30: biên 10:30 -> còn 27m30s = 1650000ms
check("M30 10:02:30 -> 1650000", msToCandleClose("30m", D("2026-12-11T10:02:30.000Z")) === 1650000);
// H1: biên 11:00 -> còn 57m30s = 3450000ms
check("H1 10:02:30 -> 3450000", msToCandleClose("1h", D("2026-12-11T10:02:30.000Z")) === 3450000);
// H4: biên 12:00 -> còn 1h57m30s = 7050000ms
check("H4 10:02:30 -> 7050000", msToCandleClose("4h", D("2026-12-11T10:02:30.000Z")) === 7050000);

// --- Biên giờ: H4 đóng lúc 00/04/08/12/16/20 UTC ---
// 03:59:00 -> H4 còn 1 phút tới 04:00
check("H4 03:59:00 -> 60000", msToCandleClose("4h", D("2026-12-11T03:59:00.000Z")) === 60000);
// 04:00:00 đúng biên -> nến mới mở, còn đủ 4h
check("H4 04:00:00 -> 14400000", msToCandleClose("4h", D("2026-12-11T04:00:00.000Z")) === 14400000);
// 23:59:30 -> H4 còn 30s tới 00:00 hôm sau
check("H4 23:59:30 -> 30000", msToCandleClose("4h", D("2026-12-11T23:59:30.000Z")) === 30000);
// M5 đúng biên 10:05:00 -> còn đủ 5 phút
check("M5 10:05:00 -> 300000", msToCandleClose("5m", D("2026-12-11T10:05:00.000Z")) === 300000);
// M15 10:14:59.500 -> còn 500ms
check("M15 10:14:59.500 -> 500", msToCandleClose("15m", D("2026-12-11T10:14:59.500Z")) === 500);

// --- Khung không tồn tại ---
check("khung lạ -> null", msToCandleClose("1d", D("2026-12-11T10:02:30.000Z")) === null);

console.log(`\n${pass} PASS, ${fail} FAIL`);
