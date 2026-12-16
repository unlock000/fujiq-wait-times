"use strict";
/* 富士急 待ち時間表（静的版）
画面構成はスペース版と同じ：日ビュー（待ち時間表）とカレンダービューを切り替える。
初期表示は日ビューで「今日」（範囲外なら最新実績日）。
カレンダー集計は assets/day-stats.js、日別明細は assets/data/fujiq-YYYY-MM.json を遅延読み込み。
混雑予想は day-stats の日平均からブラウザ側で動的計算する（スペース版と同一ロジック）。 */
const STATS = window.DAY_STATS;
const DATES = STATS.dates;
const FIRST = STATS.meta.first;
const LAST = STATS.meta.last;
const STAGE_NAMES = ["空いている", "普通", "やや混雑", "混雑", "激混み"];
const STAGE_SHORT = ["空", "普通", "やや混", "混み", "激混み"];
/* 表示色（スペース版と同一）：STAGE_COLORS=バッジ用の濃色、STAGE_BG=セル・チップ地色のパステル */
const STAGE_COLORS = ["var(--ss0)", "var(--ss1)", "var(--ss2)", "var(--ss3)", "var(--ss4)"];
const STAGE_BG = ["var(--s0)", "var(--s1)", "var(--s2)", "var(--s3)", "var(--s4)"];
/* 日別表の数値セルの地色（スペース版 cellColor と同じ段階） */
function cellColor(n) {
if (n <= 20) return "#b7e4c7";
if (n <= 40) return "#e9f5a8";
if (n <= 60) return "#ffe066";
if (n <= 90) return "#ffa94d";
return "#ff8787";
}
const MODES = {
omote: { label: "表", sub: "対象14機種"},
ura: { label: "裏", sub: "4大コースター"},
despair: { label: "絶望", sub: "絶望要塞"},
};
const COASTERS4 = ["FUJIYAMA", "ZOKKON", "高飛車", "ええじゃないか"];
const DESPAIR_NAME = "絶望要塞 -IMPOSSIBLE GAMES";
/* 日別表の名前列の短縮名（スペース版 SHORT_NAMES と同一・表示専用） */
const SHORT_NAMES = {
"戦慄迷宮 ～闇に蠢く病棟～": "戦慄迷宮",
"絶望要塞 -IMPOSSIBLE GAMES": "絶望要塞",
"進撃の巨人 THE RIDE": "進撃の巨人",
"3Dシューティングライド 科学忍具道場": "科学忍具道場",
"忍術修練所 -NARUTO NINJUTSU PHOTO STUDIO-": "忍術修練所",
"リサとガスパールのそらたびにっき": "そらたびにっき",
"リサとガスパールのミラーメイズ": "ミラーメイズ",
"リラックマのまくまくスイーツバイキング": "リラックマ バイキング",
"すみっコぐらしのバルーン‧カップケーキ": "すみっコ バルーン",
"エッフェル塔のカルーセル": "カルーセル",
"FUJIYAMAスカイデッキ": "スカイデッキ",
"FUJIYAMAウォーク": "ウォーク",
"FUJIYAMAスライダー": "スライダー",
"ほぼほぼジェットコースターV": "ほぼほぼコースター",
"San-X Paradise Secret Party": "San-X Paradise",
};
function shortName(name) { return SHORT_NAMES[name] || name;}
let mode = "omote";
let view = "day"; // "day" | "calendar"（スペース版と同じく初期表示は日ビュー）
let viewYear, viewMonth; // viewMonth: 1-12
let selectedDate = null;

/* ---------------- date utils ---------------- */
function pad(n) { return String(n).padStart(2, "0");}
function fmt(y, m, d) { return `${y}-${pad(m)}-${pad(d)}`;}
function parseDS(ds) { const [y, m, d] = ds.split("-").map(Number); return new Date(y, m - 1, d);}
function toDS(dt) { return fmt(dt.getFullYear(), dt.getMonth() + 1, dt.getDate());}
function addDays(ds, n) { const dt = parseDS(ds); dt.setDate(dt.getDate() + n); return toDS(dt);}
function dowOf(ds) { return parseDS(ds).getDay();} // 0=Sun..6=Sat
function jpDate(ds) {
const dt = parseDS(ds);
return `${dt.getFullYear()}年${dt.getMonth() + 1}月${dt.getDate()}日（${"日月火水木金土"[dt.getDay()]}）`;
}

/* ---------------- Japanese holidays (スペース factors.ts と同方式の近似) ---------------- */
const _holCache = {};
function jpHolidays(year) {
if (_holCache[year]) return _holCache[year];
const h = new Set();
const add = (m, d) => h.add(fmt(year, m, d));
[[1, 1], [2, 11], [2, 23], [4, 29], [5, 3], [5, 4], [5, 5], [8, 11], [11, 3], [11, 23]]
.forEach(([m, d]) => add(m, d));
const nthMonday = (m, n) => {
const first = new Date(year, m - 1, 1);
const firstMon = 1 + ((1 - first.getDay() + 7) % 7);
return fmt(year, m, firstMon + 7 * (n - 1));
};
h.add(nthMonday(1, 2)); h.add(nthMonday(7, 3)); h.add(nthMonday(9, 3)); h.add(nthMonday(10, 2));
add(3, 20); add(9, 23); // 春分・秋分（近似）
// 国民の休日
for (const ds of [...h]) {
const mid = addDays(ds, 1);
const md = parseDS(mid);
if (md.getFullYear() === year && md.getDay() >= 1 && md.getDay() <= 5 &&
!h.has(mid) && h.has(addDays(ds, 2))) h.add(mid);
}
// 振替休日
for (const ds of [...h].sort()) {
if (parseDS(ds).getDay() === 0) {
let sub = addDays(ds, 1);
while (h.has(sub)) sub = addDays(sub, 1);
if (parseDS(sub).getFullYear() === year) h.add(sub);
}
}
_holCache[year] = h;
return h;
}
function isHoliday(ds) { return jpHolidays(Number(ds.slice(0, 4))).has(ds);}
function isOffDay(ds) { const w = dowOf(ds); return w === 0 || w === 6 || isHoliday(ds);}
function isWeekendOrHoliday(ds) { return isOffDay(ds);}

/* 連休（3日以上の連続した休日）判定：その日を含む off-day の連続区間の長さ */
const _runCache = {};
function offRunLength(ds) {
if (ds in _runCache) return _runCache[ds];
if (!isOffDay(ds)) { _runCache[ds] = 0; return 0;}
let len = 1;
let cur = ds;
while (isOffDay(addDays(cur, -1))) { cur = addDays(cur, -1); len++;}
cur = ds;
while (isOffDay(addDays(cur, 1))) { cur = addDays(cur, 1); len++;}
_runCache[ds] = len;
return len;
}
/* 日の分類: holiday / renkyu（3連休以上の一部）/ ordinary */
function dayCategory(ds) {
if (isHoliday(ds)) return "holiday";
if (isOffDay(ds) && offRunLength(ds) >= 3) return "renkyu";
return "ordinary";
}

/* ---------------- stages ---------------- */
function thresholdsFor(m, ds) {
if (m === "omote") return [25, 40, 55, 75];
if (m === "ura") return isWeekendOrHoliday(ds)? [35, 50, 60, 75]: [25, 35, 45, 60];
return isWeekendOrHoliday(ds)? [25, 30, 40, 55]: [15, 20, 25, 35]; // despair
}
function stageOf(value, th) {
for (let i = 0; i < th.length; i++) if (value <= th[i]) return i;
return 4;
}

/* ---------------- series daily average ---------------- */
function seriesAvg(m, ds) {
const e = DATES[ds];
if (!e ||!e.open) return null;
const s = e[m];
return s? s.avg: null;
}

/* ---------------- forecast core (2026-11-28 決定の新ロジック) ---------------- */
function mean(vals) { return vals.reduce((a, b) => a + b, 0) / vals.length;}
function trimmedMean(vals) {
if (vals.length >= 5) {
const s = [...vals].sort((a, b) => a - b).slice(1, -1);
return mean(s);
}
return mean(vals);
}
/* 同じ曜日の直近 weeks 暦週分を集める。minExpand 件未満なら窓の外まで遡る */
function collectSamples(avgFn, target, weeks, minExpand) {
const out = [];
let k = 1;
while (k <= 520) {
const ds = addDays(target, -7 * k);
const v = avgFn(ds);
if (v!= null) out.push(v);
if (k >= weeks && out.length >= minExpand) break;
if (ds <= FIRST) break;
k++;
}
return out;
}
/* 勢い補正：直近14日（D-14..D-1）平均 ÷ その前14日（D-28..D-15）平均、0.90〜1.10 に制限 */
function momentum(avgFn, target) {
const recent = [], prev = [];
for (let k = 1; k <= 14; k++) { const v = avgFn(addDays(target, -k)); if (v!= null) recent.push(v);}
for (let k = 15; k <= 28; k++) { const v = avgFn(addDays(target, -k)); if (v!= null) prev.push(v);}
if (recent.length < 10 || prev.length < 10) return { factor: 1, raw: null};
const raw = mean(recent) / mean(prev);
return { factor: Math.max(0.9, Math.min(1.1, raw)), raw};
}
const _busyCache = {};
function busyAverage(m) {
if (m in _busyCache) return _busyCache[m];
const vals = [];
for (const ds of Object.keys(DATES)) {
if (ds > LAST) continue;
const cat = dayCategory(ds);
if (cat!== "holiday" && cat!== "renkyu") continue;
const v = seriesAvg(m, ds);
if (v!= null) vals.push(v);
}
_busyCache[m] = vals.length? mean(vals): null;
return _busyCache[m];
}
/* 絶望専用（2026-12-17 変更・検証済み）：直近28日を平日グループ（月〜金・祝日除く）／
休日グループ（土日祝）に分け、対象日と同じグループの日平均の中央値を基礎値にする。
8日分未満なら窓を広げる（56日→112日→全期間）。 */
function median(vals) {
const s = [...vals].sort((a, b) => a - b);
const n = s.length;
return n % 2? s[(n - 1) / 2]: (s[n / 2 - 1] + s[n / 2]) / 2;
}
function collectPoolSamples(avgFn, target) {
const off = isOffDay(target);
for (const win of [28, 56, 112, 99999]) {
const out = [];
for (let k = 1; k <= win; k++) {
const d = addDays(target, -k);
if (d < FIRST) break;
if (isOffDay(d)!== off) continue;
const v = avgFn(d);
if (v!= null) out.push(v);
}
if (out.length >= 8 || win === 99999) return out;
}
return [];
}
const _fcCache = {};
function forecast(ds) {
const key = mode + "|" + ds;
if (key in _fcCache) return _fcCache[key];
const avgFn = d => seriesAvg(mode, d);
if (mode === "despair") {
const pool = collectPoolSamples(avgFn, ds);
if (!pool.length) { _fcCache[key] = null; return null;}
const core = median(pool);
const mom = momentum(avgFn, ds);
const value = core * mom.factor;
const th = thresholdsFor(mode, ds);
const result = {
value, display: Math.round(value), stage: stageOf(value, th),
core, momentum: mom.factor, momentumRaw: mom.raw, nSamples: pool.length,
comps: [{ label: "基本値（直近28日グループ中央値×勢い補正）", v: value, w: 2}],
pool: true, groupLabel: isOffDay(ds)? "休日グループ": "平日グループ",
};
_fcCache[key] = result;
return result;
}
const samples = collectSamples(avgFn, ds, 26, 4);
if (!samples.length) { _fcCache[key] = null; return null;}
const core = trimmedMean(samples);
const mom = momentum(avgFn, ds);
const base = core * mom.factor;
const comps = [{ label: "基本値（26週平均×勢い補正）", v: base, w: 2}];
const cat = dayCategory(ds);
if (cat === "holiday" || cat === "renkyu") {
const busy = busyAverage(mode);
if (busy!= null) comps.push({ label: "祝日・連休日の平均", v: busy, w: 1.5});
}
const y = Number(ds.slice(0, 4)), mo = Number(ds.slice(5, 7)), dd = Number(ds.slice(8, 10));
if (mo === 12) {
const prevSame = avgFn(fmt(y - 1, 12, dd));
if (prevSame!= null) comps.push({ label: "前年同日", v: prevSame, w: 1});
if (dd >= 26) {
const vals = [];
for (let d = 26; d <= 31; d++) { const v = avgFn(fmt(y - 1, 12, d)); if (v!= null) vals.push(v);}
if (vals.length) comps.push({ label: "前年年末（12/26〜31）平均", v: mean(vals), w: 1.5});
}
}
const value = comps.reduce((s, c) => s + c.v * c.w, 0) / comps.reduce((s, c) => s + c.w, 0);
const th = thresholdsFor(mode, ds);
const result = {
value, display: Math.round(value), stage: stageOf(value, th),
core, momentum: mom.factor, momentumRaw: mom.raw, nSamples: samples.length, comps,
};
_fcCache[key] = result;
return result;
}

/* 予想の対象期間：実績の翌日 〜 その年の12/31（実績最終日が12月なら翌年の12/31） */
const LAST_DT = parseDS(LAST);
const FORECAST_END = fmt(LAST_DT.getFullYear() + (LAST_DT.getMonth() === 11? 1: 0), 12, 31);
function isForecastDate(ds) { return ds > LAST && ds <= FORECAST_END;}

/* ---------------- 混雑の要因メモ（スペース版 factors.ts の移植） ----------------
祝日名・連休位置、その日の記録に多いステータス（明細データから集計）、
季節要因。祝日名はスペース版と同じ標準名テーブル（2025〜2027）を使う。 */
const _namedHolCache = {};
function namedHolidays(year) {
if (_namedHolCache[year]) return _namedHolCache[year];
const eq = { 2025: [20, 23], 2026: [20, 23], 2027: [20, 23]}[year] || [20, 23];
const map = new Map();
const nthMonday = n => {
return m => {
const firstDow = new Date(year, m - 1, 1).getDay();
const offset = (8 - firstDow) % 7;
return fmt(year, m, 1 + offset + (n - 1) * 7);
};
};
const add = (ds, name) => map.set(ds, name);
add(fmt(year, 1, 1), "元日");
add(nthMonday(2)(1), "成人の日");
add(fmt(year, 2, 11), "建国記念の日");
add(fmt(year, 2, 23), "天皇誕生日");
add(fmt(year, 3, eq[0]), "春分の日");
add(fmt(year, 4, 29), "昭和の日");
add(fmt(year, 5, 3), "憲法記念日");
add(fmt(year, 5, 4), "みどりの日");
add(fmt(year, 5, 5), "こどもの日");
add(nthMonday(3)(7), "海の日");
add(fmt(year, 8, 11), "山の日");
add(nthMonday(3)(9), "敬老の日");
add(fmt(year, 9, eq[1]), "秋分の日");
add(nthMonday(2)(10), "スポーツの日");
add(fmt(year, 11, 3), "文化の日");
add(fmt(year, 11, 23), "勤労感謝の日");
// 国民の休日
for (let m = 1; m <= 12; m++) {
const dim = new Date(year, m, 0).getDate();
for (let d = 1; d <= dim; d++) {
const ds = fmt(year, m, d);
const dow = parseDS(ds).getDay();
if (dow === 0 || dow === 6 || map.has(ds)) continue;
if (map.has(addDays(ds, -1)) && map.has(addDays(ds, 1))) map.set(ds, "国民の休日");
}
}
// 振替休日
for (const ds of [...map.keys()].sort()) {
if (parseDS(ds).getDay() === 0) {
let next = addDays(ds, 1);
while (map.has(next)) next = addDays(next, 1);
if (Number(next.slice(0, 4)) === year) map.set(next, "振替休日");
}
}
_namedHolCache[year] = map;
return map;
}
function holidayName(ds) {
return namedHolidays(Number(ds.slice(0, 4))).get(ds) || null;
}
function isRestDayF(ds) {
const w = dowOf(ds);
return w === 0 || w === 6 || holidayName(ds)!= null;
}
function restRunF(ds) {
if (!isRestDayF(ds)) return null;
let start = ds;
while (isRestDayF(addDays(start, -1))) start = addDays(start, -1);
let end = ds;
while (isRestDayF(addDays(end, 1))) end = addDays(end, 1);
let len = 0, index = -1;
for (let cur = start;; cur = addDays(cur, 1)) {
if (cur === ds) index = len;
len++;
if (cur === end) break;
}
return { len, index};
}
function calendarFactors(ds) {
const out = [];
const hol = holidayName(ds);
if (hol) out.push(`祝日（${hol}）`);
const run = restRunF(ds);
if (run && run.len >= 3) {
const pos = run.index === 0? "初日": run.index === run.len - 1? "最終日": "中日";
out.push(`${run.len}連休の${pos}`);
} else {
const nextRun = restRunF(addDays(ds, 1));
if (nextRun && nextRun.len >= 3 && nextRun.index === 0) out.push(`${nextRun.len}連休の前日`);
}
return out;
}
function seasonFactors(ds) {
const m = Number(ds.slice(5, 7)), d = Number(ds.slice(8, 10));
const out = [];
if (m === 10) out.push("ハロウィン期間で、仮装イベント等でにぎわいやすい時期");
if (m === 11 && d >= 11 && d <= 25) out.push("河口湖の紅葉ピークの時期で、周辺エリア全体の来訪者が増えやすい");
else if (m === 11) out.push("河口湖の紅葉シーズンで、周辺エリアの来訪者が増えやすい時期");
if ((m === 7 && d >= 20) || m === 8) out.push("夏休み期間で、家族連れが増えやすい時期");
if (m === 8 && d >= 10 && d <= 16) out.push("お盆期間で、帰省・旅行の移動と重なりやすい");
if ((m === 4 && d >= 29) || (m === 5 && d <= 6)) out.push("ゴールデンウィーク期間");
if (m === 12 && d >= 20 && d <= 25) out.push("クリスマス期間");
if ((m === 12 && d >= 29) || (m === 1 && d <= 3)) out.push("年末年始の休暇期間");
if ((m === 3 && d >= 20) || (m === 4 && d <= 5)) out.push("春休み期間で、家族連れや学生が増えやすい時期");
return out;
}
/* ：明細データの全セルから、天気・休止系ステータスの出現コマ数を数える */
const STATUS_LABELS = ["強風", "雨", "霜", "運休"];
/* 主要アトラクションの終日運休（スペース版 server の closedMajors と同じ定義・同じ並び）：
対象機種にその日の記録があり、数値の待ち時間が1件もない日を終日運休とする */
const MAJOR_ATTRACTIONS = ["FUJIYAMA", "ド・ドドンパ", "ええじゃないか", "高飛車", "ZOKKON"];
function closedMajorsOf(day) {
if (!day) return [];
return MAJOR_ATTRACTIONS.filter(name => {
const row = day.rows[name];
if (!row) return false;
const vals = Object.keys(row).map(t => row[t]);
return vals.length > 0 &&!vals.some(v => typeof v === "number");
});
}
function dataFactors(day) {
if (!day) return [];
const counts = {};
for (const a of Object.keys(day.rows)) {
const row = day.rows[a];
for (const t of Object.keys(row)) {
const v = row[t];
if (typeof v === "string" && STATUS_LABELS.includes(v)) counts[v] = (counts[v] || 0) + 1;
}
}
const out = [];
const parts = STATUS_LABELS.filter(k => (counts[k] || 0) >= 10).map(k => `${k}${counts[k]}コマ`);
if (parts.length) out.push(`${parts.join("・")}の記録が多い日`);
const closed = closedMajorsOf(day);
if (closed.length) out.push(`${closed.join("・")}が終日運休で、稼働中のアトラクションに需要が集中した可能性`);
return out;
}
function factorMemoHTML(ds, day) {
const groups = [
{ tag: "事実", chip: "#1971c2", items: calendarFactors(ds)},
{ tag: "データ", chip: "#c92a2a", items: dataFactors(day)},
{ tag: "推定", chip: "#e8590c", items: seasonFactors(ds)},
].filter(g => g.items.length > 0);
const body = groups.length === 0
? `<p class="fnone">特記すべき要因はありません（通常の平日）。</p>`
: `<ul>${groups.map(g =>
`<li><span class="ftag" style="background:${g.chip}">${g.tag}</span><span>${g.items.join("／")}</span></li>`).join("")}</ul>`;
return `<details class="factors" aria-label="混雑の要因メモ"><summary>混雑の要因メモ<span class="chev" aria-hidden="true">▼</span></summary>${body}</details>`;
}

/* ---------------- calendar ---------------- */
const grid = document.getElementById("calGrid");
const monthSelect = document.getElementById("monthSelect");
const detailEl = document.getElementById("detail");
const dayViewEl = document.getElementById("dayView");
const calViewEl = document.getElementById("calView");
const datePicker = document.getElementById("datePicker");

function monthList() {
const out = [];
let y = Number(FIRST.slice(0, 4)), m = Number(FIRST.slice(5, 7));
const ey = Number(FORECAST_END.slice(0, 4)), em = Number(FORECAST_END.slice(5, 7));
while (y < ey || (y === ey && m <= em)) {
out.push([y, m]);
m++; if (m > 12) { m = 1; y++;}
}
return out;
}
function renderMonthOptions() {
monthSelect.innerHTML = monthList()
.map(([y, m]) => `<option value="${y}-${m}">${y}年${m}月</option>`).join("");
}
function clampView() {
const list = monthList();
const cur = viewYear * 100 + viewMonth;
const first = list[0][0] * 100 + list[0][1];
const last = list[list.length - 1][0] * 100 + list[list.length - 1][1];
if (cur < first) { viewYear = list[0][0]; viewMonth = list[0][1];}
if (cur > last) { viewYear = list[list.length - 1][0]; viewMonth = list[list.length - 1][1];}
}
function shiftMonth(delta) {
viewMonth += delta;
while (viewMonth < 1) { viewMonth += 12; viewYear--;}
while (viewMonth > 12) { viewMonth -= 12; viewYear++;}
clampView();
renderCalendar();
}
/* 今日のライブ速報（GitHub版のみ）：today.json の stats をカレンダーの
今日のマスに重ねる。読み込みは日ビューと共用の loadToday を使う。 */
let _todayData = undefined;
function ensureTodayForCalendar() {
if (_todayData !== undefined) return;
_todayData = null;
loadToday().then(d => { _todayData = d; if (view === "calendar") renderCalendar(); });
}
function cellHTML(ds) {
const dt = parseDS(ds);
const dnumCls = dt.getDay() === 0? "dnum sun": dt.getDay() === 6? "dnum sat": "dnum";
const head = `<span class="${dnumCls}">${dt.getDate()}</span>`;
const e = DATES[ds];
if (ds === todayLocal() && _todayData) {
const t = _todayData[ds];
if (t && t.open === false) return `<div class="cell closed" data-date="${ds}">${head}<span class="closedlab">休園</span></div>`;
const s = t && t.stats && t.stats[mode];
if (s && typeof s.avg === "number") {
const st = stageOf(s.avg, thresholdsFor(mode, ds));
return `<div class="cell" data-date="${ds}" style="background:${STAGE_BG[st]}">${head}<span class="kari" style="color:#c92a2a">速報</span>` +
`<span class="badge" style="background:${STAGE_COLORS[st]}">${STAGE_SHORT[st]}</span>` +
`<span class="avg">${Math.round(s.avg)}分</span></div>`;
}
}
if (isForecastDate(ds)) {
const fc = forecast(ds);
if (!fc) return `<div class="cell fc" data-date="${ds}">${head}<span class="note">予想なし</span></div>`;
return `<div class="cell fc" data-date="${ds}" style="background:${STAGE_BG[fc.stage]}">${head}<span class="kari">仮</span>` +
`<span class="badge" style="background:${STAGE_COLORS[fc.stage]}">${STAGE_SHORT[fc.stage]}</span>` +
`<span class="avg">${fc.display}分</span></div>`;
}
if (!e) return `<div class="cell closed" data-date="${ds}">${head}<span class="closedlab">データなし</span></div>`;
if (!e.open) return `<div class="cell closed" data-date="${ds}">${head}<span class="closedlab">休園</span></div>`;
const s = e[mode];
if (!s) return `<div class="cell" data-date="${ds}">${head}<span class="kyushi">休止</span><span class="avg" style="color:var(--status-tx)">—</span></div>`;
const st = stageOf(s.avg, thresholdsFor(mode, ds));
return `<div class="cell" data-date="${ds}" style="background:${STAGE_BG[st]}">${head}` +
`<span class="badge" style="background:${STAGE_COLORS[st]}">${STAGE_SHORT[st]}</span>` +
`<span class="avg">${Math.round(s.avg)}分</span></div>`;
}
function renderCalendar() {
clampView();
ensureTodayForCalendar();
monthSelect.value = `${viewYear}-${viewMonth}`;
const firstDow = new Date(viewYear, viewMonth - 1, 1).getDay();
const daysInMonth = new Date(viewYear, viewMonth, 0).getDate();
let html = "";
for (let i = 0; i < firstDow; i++) html += `<div class="cell blank"></div>`;
for (let d = 1; d <= daysInMonth; d++) html += cellHTML(fmt(viewYear, viewMonth, d));
grid.innerHTML = html;
grid.querySelectorAll(".cell[data-date]").forEach(c => {
if (c.dataset.date === selectedDate) c.classList.add("sel");
c.addEventListener("click", () => openDay(c.dataset.date));
});
const chip = document.getElementById("calModeChip");
if (mode === "ura") { chip.textContent = "裏モード（4大コースター基準）"; chip.classList.remove("hidden");}
else if (mode === "despair") { chip.textContent = "絶望モード（絶望要塞基準）"; chip.classList.remove("hidden");}
else chip.classList.add("hidden");
const list = monthList();
const cur = viewYear * 100 + viewMonth;
document.getElementById("navPrevMonth").disabled = cur <= list[0][0] * 100 + list[0][1];
document.getElementById("navPrevYear").disabled = cur - 100 < list[0][0] * 100 + list[0][1];
document.getElementById("navNextMonth").disabled = cur >= list[list.length - 1][0] * 100 + list[list.length - 1][1];
document.getElementById("navNextYear").disabled = cur + 100 > list[list.length - 1][0] * 100 + list[list.length - 1][1];
}

/* ---------------- view switching ---------------- */
function setView(v) {
view = v;
dayViewEl.classList.toggle("hidden", v!== "day");
calViewEl.classList.toggle("hidden", v!== "calendar");
datePicker.classList.toggle("hidden", v!== "day");
const dayBtn = document.getElementById("viewDayBtn");
const calBtn = document.getElementById("viewCalBtn");
dayBtn.classList.toggle("on", v === "day");
calBtn.classList.toggle("on", v === "calendar");
dayBtn.setAttribute("aria-selected", String(v === "day"));
calBtn.setAttribute("aria-selected", String(v === "calendar"));
if (v === "calendar") renderCalendar();
}
/* カレンダーの日タップ：その日を選んで日ビューへ（スペース版 openDay と同じ） */
function openDay(ds) {
selectedDate = ds;
setView("day");
window.scrollTo(0, 0);
renderDay(ds);
}

/* ---------------- day navigation ---------------- */
/* 前日/翌日は実績日＋予想日を1本の並びとして歩く（スペース版 navDates と同じ） */
function navDates() {
const all = Object.keys(DATES).sort();
let cur = addDays(LAST, 1);
while (cur <= FORECAST_END) { all.push(cur); cur = addDays(cur, 1);}
return all;
}
function goDay(delta) {
const nav = navDates();
const idx = nav.indexOf(selectedDate);
const next = nav[idx + delta];
if (next) { selectedDate = next; renderDay(next);}
}
function renderDayHeader() {
const nav = navDates();
const idx = nav.indexOf(selectedDate);
document.getElementById("dayTitle").textContent = jpDate(selectedDate);
document.getElementById("dayPrev").disabled = idx <= 0;
document.getElementById("dayNext").disabled = idx < 0 || idx >= nav.length - 1;
datePicker.value = selectedDate;
}

/* ---------------- today (live) ----------------
GitHub Actions が1時間ごとに assets/data/today.json を更新する。
表示日が「今日」のときだけ取得を試み、失敗・データなしなら従来表示にフォールバック。 */
function todayLocal() { return toDS(new Date());}
let _todayPromise = null;
function loadToday() {
if (!_todayPromise) {
_todayPromise = fetch(`assets/data/today.json?t=${Date.now()}`)
.then(r => { if (!r.ok) throw new Error("load failed"); return r.json();})
.catch(() => null);
}
return _todayPromise;
}
/* 日別表のセル描画（表示専用）：数値は値ごとのパステル地色、文字列はステータス表示 */
function dayCells(row, times) {
return times.map(t => {
const v = row[t];
if (v === undefined || v === null) return `<td class="dim">·</td>`;
if (typeof v === "number") return `<td class="num" style="background:${cellColor(v)}">${v}</td>`;
return `<td class="status">${v}</td>`;
}).join("");
}
/* 日別表本体：右端にアトラクションごとの平均列（スペース版と同じ並び）。
filter があればそのアトラクションだけの行にする（裏＝4大コースター／絶望＝絶望要塞）。 */
function dayTableHTML(day, filter) {
let order = STATS.meta.attractions.filter(a => day.rows[a]);
if (filter) order = order.filter(a => filter.includes(a));
const head = `<tr><th class="attr">アトラクション</th>${day.times.map(t => `<th>${t}</th>`).join("")}<th>平均</th></tr>`;
const body = order.map(a => {
const row = day.rows[a];
const nums = day.times.map(t => row[t]).filter(v => typeof v === "number");
const avg = nums.length? Math.round(nums.reduce((x, y) => x + y, 0) / nums.length): null;
const avgCell = avg!= null
? `<td class="avgc" style="background:${cellColor(avg)}">${avg}</td>`
: `<td class="avgc">—</td>`;
const label = shortName(a);
return `<tr><td class="attr"${label!== a? ` title="${a}"`: ""}>${label}</td>${dayCells(row, day.times)}${avgCell}</tr>`;
}).join("");
return `<div class="tblwrap"><table class="day">${head}${body}</table></div>`;
}
function renderToday(day) {
const ds = selectedDate;
const chips = Object.keys(MODES).map(mk => {
const s = day.stats && day.stats[mk];
if (!s) return `<span class="chip">${MODES[mk].label}：終日休止</span>`;
const st = stageOf(s.avg, thresholdsFor(mk, ds));
return `<span class="chip">${MODES[mk].label}：平均 ${Math.round(s.avg)}分・最大 ${s.max}分</span>` +
`<span class="chip stage" style="background:${STAGE_BG[st]}">${STAGE_NAMES[st]}</span>`;
}).join("");
const fetched = day.fetched_at? `（${day.fetched_at.slice(11, 16)} 取得）`: "";
detailEl.innerHTML =
`<div class="chips">${chips}</div>` +
factorMemoHTML(ds, day) +
dayTableHTML(day, null) +
`<p class="sub" style="margin-top:8px">本日のライブデータ${fetched}。確定記録は翌日以降に反映されます。「·」は記録なし／運休・案内終了など。数値は分（公式アプリと数分ずれる場合があります）。右端の「平均」はそのアトラクションのその日の平均待ち時間です。</p>`;
}

/* ---------------- detail ---------------- */
const _monthCache = {};
function loadMonth(month) {
if (!_monthCache[month]) {
_monthCache[month] = fetch(`assets/data/fujiq-${month}.json`)
.then(r => { if (!r.ok) throw new Error("load failed"); return r.json();})
.catch(() => null);
}
return _monthCache[month];
}
/* 終日休止日の理由：対象機種の記録で最も多いステータス（スペース版と同じ集計） */
function suspendedReason(day, targets) {
const counts = {};
for (const name of targets) {
const row = day.rows[name];
if (!row) continue;
for (const t of Object.keys(row)) {
const v = row[t];
if (typeof v === "string" && v!== "-" && v!== "") counts[v] = (counts[v] || 0) + 1;
}
}
let best = null, bestN = 0;
for (const k of Object.keys(counts)) if (counts[k] > bestN) { best = k; bestN = counts[k];}
return best;
}
async function renderDay(ds) {
selectedDate = ds;
renderDayHeader();
if (ds === todayLocal()) {
const t = await loadToday();
if (selectedDate!== ds) return;
const tday = t && t[ds];
if (tday && tday.rows && Object.keys(tday.rows).length) { renderToday(tday); return;}
}
const e = DATES[ds];
if (isForecastDate(ds)) {
const fc = forecast(ds);
if (!fc) { detailEl.innerHTML = `<p class="msg">この日の予想は計算できませんでした。</p>`; return;}
const parts = fc.comps.map(c => `${c.label} ${c.v.toFixed(1)}分（重み${c.w}）`).join("／");
const coreText = fc.pool
? `直近28日・${fc.groupLabel} ${fc.nSamples}件の中央値 ${fc.core.toFixed(1)}分 × 勢い補正 ${fc.momentum.toFixed(2)}`
: `同じ曜日 ${fc.nSamples}件の最大・最小を除いた平均 ${fc.core.toFixed(1)}分 × 勢い補正 ${fc.momentum.toFixed(2)}` + (fc.comps.length > 1? `、さらに ${parts} を重み付きで混合`: "");
detailEl.innerHTML =
`<div class="panel dashed">` +
`<p class="ptitle">混雑予想</p>` +
`<div class="prow"><span class="stagepill" style="background:${STAGE_BG[fc.stage]}">${STAGE_NAMES[fc.stage]}<span class="avgpart">予想平均${fc.display}分</span></span>` +
`<span class="kari-tag">予想</span></div>` +
`<p class="ptext">内訳：${coreText}。あくまで過去の実績からの推定です。</p>` +
`<p class="ptext">この日の実績データはまだありません。実績が取り込まれると実績表示に切り替わります。</p></div>`;
return;
}
if (!e) { detailEl.innerHTML = `<p class="msg">この日のデータはありません。</p>`; return;}
if (!e.open) {
detailEl.innerHTML =
`<div class="panel gray center" role="status"><p class="ptitle">休園日</p>` +
`<p class="ptext">この日は休園のため、待ち時間の記録はありません。</p></div>`;
return;
}
/* 裏／絶望モードで対象機種が終日休止の日：表ではなく終日休止パネル（スペース版と同じ） */
const suspended = mode!== "omote" &&!e[mode];
detailEl.innerHTML = `<p class="msg">読み込み中…</p>`;
const data = await loadMonth(ds.slice(0, 7));
if (selectedDate!== ds) return;
const day = data && data[ds];
if (suspended) {
const targets = mode === "ura"? COASTERS4: [DESPAIR_NAME];
const reason = day? suspendedReason(day, targets): null;
const targetLabel = mode === "ura"? "4大コースター（FUJIYAMA・ZOKKON・高飛車・ええじゃないか）": "絶望要塞";
detailEl.innerHTML =
factorMemoHTML(ds, day) +
`<div class="panel center" role="status"><p class="ptitle">終日休止</p>` +
`<p class="ptext">この日は${targetLabel}が終日休止のため、待ち時間の記録がありません（園自体は営業日です）。</p>` +
(reason? `<p style="margin:8px 0 0">休止理由：<strong>${reason}</strong></p>`: "") + `</div>`;
return;
}
if (!day) { detailEl.innerHTML = `<p class="msg">明細データを読み込めませんでした。</p>`; return;}
const s = e[mode];
const st = stageOf(s.avg, thresholdsFor(mode, ds));
const modeNote = mode === "ura"
? `<span class="modenote">（4大コースター4機種の平均から評価）</span>`
: mode === "despair"? `<span class="modenote">（絶望要塞の平均から評価）</span>`: "";
const filter = mode === "ura"? COASTERS4: mode === "despair"? [DESPAIR_NAME]: null;
detailEl.innerHTML =
`<div class="daymeta"><span class="stagepill" style="background:${STAGE_BG[st]}">${STAGE_NAMES[st]}<span class="avgpart">平均${Math.round(s.avg)}分</span></span>` +
`<span class="maxtext">最大待ち時間 <strong>${s.max}分</strong></span>${modeNote}</div>` +
factorMemoHTML(ds, day) +
dayTableHTML(day, filter) +
`<p class="sub" style="margin-top:8px">単位は分。右端の「平均」はそのアトラクションのその日の平均待ち時間です。</p>`;
}

/* ---------------- mode toggles ---------------- */
function updateModeUI() {
const uraBtn = document.getElementById("modeUraBtn");
const despairBtn = document.getElementById("modeDespairBtn");
uraBtn.textContent = mode === "ura"? "表": "裏";
uraBtn.classList.toggle("on", mode === "ura");
uraBtn.setAttribute("aria-pressed", String(mode === "ura"));
uraBtn.setAttribute("aria-label", mode === "ura"? "表モードに戻す": "裏モードに切り替える");
despairBtn.classList.toggle("on", mode === "despair");
despairBtn.setAttribute("aria-pressed", String(mode === "despair"));
despairBtn.setAttribute("aria-label", mode === "despair"? "通常モードに戻す": "絶望モードに切り替える");
}
function onModeChange() {
updateModeUI();
renderCalendar();
if (view === "day" && selectedDate) renderDay(selectedDate);
}

/* ---------------- init ---------------- */
document.getElementById("modeUraBtn").addEventListener("click", () => {
mode = mode === "ura"? "omote": "ura";
onModeChange();
});
document.getElementById("modeDespairBtn").addEventListener("click", () => {
mode = mode === "despair"? "omote": "despair";
onModeChange();
});
document.getElementById("viewDayBtn").addEventListener("click", () => setView("day"));
document.getElementById("viewCalBtn").addEventListener("click", () => setView("calendar"));
document.getElementById("dayPrev").addEventListener("click", () => goDay(-1));
document.getElementById("dayNext").addEventListener("click", () => goDay(1));
datePicker.min = FIRST;
datePicker.max = FORECAST_END;
datePicker.addEventListener("change", () => {
if (datePicker.value) { selectedDate = datePicker.value; renderDay(selectedDate);}
});
document.getElementById("navPrevYear").addEventListener("click", () => shiftMonth(-12));
document.getElementById("navPrevMonth").addEventListener("click", () => shiftMonth(-1));
document.getElementById("navNextMonth").addEventListener("click", () => shiftMonth(1));
document.getElementById("navNextYear").addEventListener("click", () => shiftMonth(12));
monthSelect.addEventListener("change", () => {
const [y, m] = monthSelect.value.split("-").map(Number);
viewYear = y; viewMonth = m;
renderCalendar();
});
const TODAY = todayLocal();
const INIT_DATE = TODAY >= FIRST && TODAY <= FORECAST_END? TODAY: LAST;
viewYear = Number(INIT_DATE.slice(0, 4));
viewMonth = Number(INIT_DATE.slice(5, 7));
renderMonthOptions();
updateModeUI();
renderCalendar();
setView("day");
renderDay(INIT_DATE);
