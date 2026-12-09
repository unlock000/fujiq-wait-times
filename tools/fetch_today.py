#!/usr/bin/env python3
"""富士急ハイランド「今日」の時間別待ち時間を取得して today.json を出力する。

データ源: parksreal.jp の当日ページ
  https://parksreal.jp/fujiq/attraction/wait-today.html
このページは全6表（31アトラクション × 30時刻）が HTML テーブルで載っているが、
数値セルだけは難読化されていて、生HTMLでは
  <td class='xxxx'><time id='yyyy'></time></td>
という空要素になっている。実際の数値はページ内の packer 難読化スクリプトが
  values[i] を、スクランブルされたID列を復号した要素IDへ流し込むことで表示される。
本スクリプトはそのスクリプトを展開・復号して ID→数値 の対応を再現し、
テーブルと突き合わせて値を復元する（ステータス文字列は生HTMLに平文で存在）。

出力形式は静的版の月別JSON（assets/data/fujiq-YYYY-MM.json）の1日分形式に合わせる:
  { "YYYY-MM-DD": { "times": [...], "rows": {アトラクション: {時刻: 値}},
                    "open": bool, "fetched_at": iso,
                    "stats": {"omote": {"avg","max","n"}|null, "ura": ..., "despair": ...} } }
stats はスペース版 day-stats と同じ定義（表=14機種 / 裏=4大コースター / 絶望=絶望要塞
の数値セルの平均・最大・件数）。app.js は chips 表示にこれを使う。
あわせて同じ内容を assets/data/live-YYYY-MM-DD.json にも書き出す（速報アーカイブ。
毎晩の再生成 build_data.py が、確定データの無い日の仮埋めに使う）。

使い方:
  python3 fetch_today.py [--out PATH] [--force] [--html FILE]
  JST 7:00〜22:00 以外はスキップする（--force で無効化）。
配置想定: リポジトリの tools/fetch_today.py（出力は ../assets/data/today.json）。
"""
import argparse, json, os, re, subprocess, sys, time
import urllib.request
from datetime import datetime, timedelta, timezone
from html.parser import HTMLParser

JST = timezone(timedelta(hours=9))
URL = "https://parksreal.jp/fujiq/attraction/wait-today.html"
UA = ("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) "
      "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1")
HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_OUT = os.path.normpath(os.path.join(HERE, "..", "assets", "data", "today.json"))

# parksreal の表ヘッダー（短縮名）→ 静的版データの正式名称
NAME_MAP = {
    "そらたびにっき": "リサとガスパールのそらたびにっき",
    "リラックマのバイキング": "リラックマのまくまくスイーツバイキング",
    "すみっコぐらしのカップケーキ": "すみっコぐらしのバルーン‧カップケーキ",
    "サンエックスパラダイス": "San-X Paradise Secret Party",
    "絶望要塞": "絶望要塞 -IMPOSSIBLE GAMES",
    "戦慄迷宮": "戦慄迷宮 ～闇に蠢く病棟～",
    "3Dシューティングライド": "3Dシューティングライド 科学忍具道場",
    "レッド・タワー": "レッド‧タワー",
    "パニック・ロック": "パニック‧ロック",
    "シャイニング・フラワー": "シャイニング‧フラワー",
    "忍術修練所 NARUTO": "忍術修練所 -NARUTO NINJUTSU PHOTO STUDIO-",
    "ミラーメイズ": "リサとガスパールのミラーメイズ",
    "ほぼほぼジェットコースター": "ほぼほぼジェットコースターV",
}

def _norm(name):
    return name.replace("‧", "・").replace(" ", "").replace("　", "")

FUJIQ_14 = ["FUJIYAMA", "ZOKKON", "高飛車", "ええじゃないか", "トンデミーナ",
            "ナガシマスカ", "鉄骨番長", "テンテコマイ", "富士飛行社",
            "進撃の巨人 THE RIDE", "3Dシューティングライド 科学忍具道場",
            "絶望要塞 -IMPOSSIBLE GAMES", "リラックマのまくまくスイーツバイキング",
            "すみっコぐらしのバルーン・カップケーキ"]
FUJIQ_4 = ["FUJIYAMA", "ZOKKON", "高飛車", "ええじゃないか"]
FUJIQ_1 = ["絶望要塞 -IMPOSSIBLE GAMES"]
MODE_SETS = {"omote": {_norm(a) for a in FUJIQ_14},
             "ura": {_norm(a) for a in FUJIQ_4},
             "despair": {_norm(a) for a in FUJIQ_1}}


def fetch(url, retries=3):
    for i in range(retries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=30) as r:
                return r.read().decode("utf-8", "ignore")
        except Exception:
            if i == retries - 1:
                break
            time.sleep(2 * (i + 1))
    p = subprocess.run(["curl", "-sS", "--max-time", "60", "-A", UA, url],
                       capture_output=True, timeout=70)
    if p.returncode == 0 and p.stdout:
        return p.stdout.decode("utf-8", "ignore")
    return None


# ---------------------------------------------------------------- packer 展開
def _parse_js_string(s, i):
    assert s[i] == "'"
    i += 1
    out = []
    while i < len(s):
        c = s[i]
        if c == "\\":
            nxt = s[i + 1]
            out.append({"n": "\n", "t": "\t", "r": "\r"}.get(nxt, nxt))
            i += 2
        elif c == "'":
            return "".join(out), i + 1
        else:
            out.append(c)
            i += 1
    raise ValueError("unterminated string")


def unpack_packer(src):
    """Dean Edwards packer 形式 (function(s,u,m,i,r,e){...})('payload',radix,count,'syms'.split('|'),0,{})) を展開する。"""
    j = src.rindex("})(")
    args = src[j + 3:]
    payload, k = _parse_js_string(args, 0)
    rest = args[k:]
    m = re.match(r",\s*(\d+)\s*,\s*(\d+)\s*,", rest)
    if not m:
        raise ValueError("packer args not found")
    radix, count = int(m.group(1)), int(m.group(2))
    symstr, _ = _parse_js_string(rest, m.end())
    syms = symstr.split("|")

    def tok(n):
        if n >= radix:
            return tok(n // radix) + tok(n % radix)
        return chr(n + 29) if n > 35 else (str(n) if n < 10 else chr(ord("a") + n - 10))

    out = payload
    for idx in range(count - 1, -1, -1):
        if idx < len(syms) and syms[idx]:
            out = re.sub(r"\b" + re.escape(tok(idx)) + r"\b",
                         syms[idx].replace("\\", "\\\\"), out)
    return out


def _js_str_array(text):
    return [m.group(1).replace("\\'", "'").replace("\\\\", "\\")
            for m in re.finditer(r"'((?:[^'\\]|\\.)*)'", text)]


def extract_value_map(html, want_ids=None):
    """ページ内の難読化スクリプトから {要素ID: 数値} を復元する。

    IDの復号シフト（文字位置 % N の N）は日によって変わる（実測：
    2026-12-01 は %4、2026-12-02 は %3）。固定値に決め打ちせず、
    want_ids（表の中に実在する要素IDの集合）へのカバー率が最大に
    なる復号（N・開始位置・符号の組み合わせ）を選ぶ。
    """
    scripts = re.findall(r"<script[^>]*>(.*?)</script>", html, re.S)
    best = None  # (coverage, map)
    for src in scripts:
        if ".split('|')" not in src or "function(s,u,m,i" not in src:
            continue
        try:
            unpacked = unpack_packer(src)
        except Exception:
            continue
        if "getElementById" not in unpacked or "charCodeAt" not in unpacked:
            continue
        mv = re.search(r"\{\s*\[((?:'[^']*'\s*,?\s*)+)\]\s*\.forEach", unpacked)
        mi = re.search(r"\(\s*\[((?:'[^']*'\s*,?\s*)+)\]\s*,\s*'getElementById'", unpacked)
        if not mv or not mi:
            continue
        values = _js_str_array(mv.group(1))
        scrambled = _js_str_array(mi.group(1))
        if len(values) != len(scrambled):
            raise ValueError(f"value/id count mismatch: {len(values)} vs {len(scrambled)}")
        for mod in range(1, 9):
            for off in range(mod):
                for sign in (1, -1):
                    out = {}
                    for val, scr in zip(values, scrambled):
                        real_id = "".join(
                            chr(ord(ch) + sign * ((i + off) % mod))
                            for i, ch in enumerate(scr))
                        out[real_id] = int(val)
                    cov = len(set(out) & want_ids) if want_ids else len(out)
                    if best is None or cov > best[0]:
                        best = (cov, out)
        if want_ids and best is not None and best[0] >= len(want_ids):
            return best[1]
    if best is None:
        raise ValueError("value script not found")
    return best[1]


# ---------------------------------------------------------------- テーブル解析
class TableParser(HTMLParser):
    """各セルを {text, time_id} で記録する。"""
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.tables = []
        self._cur = None
        self._row = None
        self._cell = None

    def handle_starttag(self, tag, attrs):
        if tag == "table":
            self._cur = []
        elif tag == "tr" and self._cur is not None:
            self._row = []
        elif tag in ("td", "th") and self._row is not None:
            self._cell = {"text": "", "time_id": None}
        elif tag == "time" and self._cell is not None:
            self._cell["time_id"] = dict(attrs).get("id")

    def handle_data(self, data):
        if self._cell is not None:
            self._cell["text"] += data

    def handle_endtag(self, tag):
        if tag in ("td", "th") and self._cell is not None:
            self._cell["text"] = re.sub(r"\s+", " ", self._cell["text"]).strip()
            self._row.append(self._cell)
            self._cell = None
        elif tag == "tr" and self._row is not None:
            if self._cur is not None:
                self._cur.append(self._row)
            self._row = None
        elif tag == "table" and self._cur is not None:
            self.tables.append(self._cur)
            self._cur = None


def parse_day(html, value_map):
    p = TableParser()
    p.feed(html)
    rows = {}
    times = []
    printed_avg = {}
    for table in p.tables:
        if not table or not table[0] or table[0][0]["text"] != "更新時間":
            continue
        headers = [NAME_MAP.get(c["text"], c["text"]) for c in table[0][1:]]
        for row in table[1:]:
            label = row[0]["text"]
            if label.replace(" ", "") == "平均":
                for name, cell in zip(headers, row[1:]):
                    if re.fullmatch(r"\d+", cell["text"]):
                        printed_avg[name] = int(cell["text"])
                continue
            if not re.fullmatch(r"\d{2}:\d{2}", label):
                continue
            if label not in times:
                times.append(label)
            for name, cell in zip(headers, row[1:]):
                if cell["time_id"] is not None:
                    if cell["time_id"] not in value_map:
                        raise ValueError(f"unknown time id: {cell['time_id']}")
                    v = value_map[cell["time_id"]]
                elif cell["text"]:
                    v = int(cell["text"]) if re.fullmatch(r"\d+", cell["text"]) else cell["text"]
                else:
                    continue
                rows.setdefault(name, {})[label] = v
    times.sort()
    return times, rows, printed_avg


def compute_stats(rows):
    stats = {}
    for mode, names in MODE_SETS.items():
        vals = [v for a, r in rows.items() if _norm(a) in names
                for v in r.values() if isinstance(v, int)]
        stats[mode] = ({"avg": round(sum(vals) / len(vals), 2), "max": max(vals), "n": len(vals)}
                       if vals else None)
    return stats


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=DEFAULT_OUT)
    ap.add_argument("--force", action="store_true", help="JST 7:00-22:00 以外でも実行する")
    ap.add_argument("--html", help="保存済みHTMLを解析する（テスト用）")
    args = ap.parse_args()

    now = datetime.now(JST)
    if not args.force and not (7 <= now.hour < 22):
        print(f"skip: JST {now:%H:%M} is outside 07:00-22:00")
        return 0
    today = now.strftime("%Y-%m-%d")

    html = open(args.html, encoding="utf-8").read() if args.html else fetch(URL)
    if not html:
        print("ERROR: failed to fetch wait-today.html", file=sys.stderr)
        return 1
    date_label = f"{now.year}年{now.month}月{now.day}日"
    if date_label not in html:
        print(f"ERROR: page does not contain today's date label ({date_label}); "
              "refusing to write possibly stale data", file=sys.stderr)
        return 1

    _probe = TableParser()
    _probe.feed(html)
    want_ids = {c["time_id"] for t in _probe.tables for row in t for c in row
                if c["time_id"]}
    if not want_ids:
        # 開園前などで数値セルがまだ1つも無い状態：値スクリプト自体が
        # ページに存在しないため、失敗ではなくスキップ扱いにする
        # （today.json は前日分のまま残し、次の定時回が拾い直す）。
        print("SKIP: no numeric values yet (park not open / no value script)")
        return 0
    value_map = extract_value_map(html, want_ids)
    times, rows, printed_avg = parse_day(html, value_map)
    if not rows:
        print("ERROR: no rows parsed", file=sys.stderr)
        return 1
    n_num = sum(1 for r in rows.values() for v in r.values() if isinstance(v, int))
    if n_num == 0:
        # 数値セルが0件（開園直後など）：空の today.json を書かずにスキップ
        print("SKIP: no numeric cells yet")
        return 0
    stats = compute_stats(rows)
    day = {"times": times, "rows": rows,
           "open": any(isinstance(v, int) for r in rows.values() for v in r.values()),
           "fetched_at": now.isoformat(timespec="seconds"),
           "stats": stats}
    os.makedirs(os.path.dirname(args.out), exist_ok=True)
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump({today: day}, f, ensure_ascii=False, separators=(",", ":"))
    # 速報アーカイブ: その日の最後の実行分が最も完全な姿になるよう毎回上書きする。
    # build_data.py が確定データの無い日の仮埋めに使う（確定が届けば置き換わる）。
    archive = os.path.join(os.path.dirname(args.out), f"live-{today}.json")
    with open(archive, "w", encoding="utf-8") as f:
        json.dump({today: day}, f, ensure_ascii=False, separators=(",", ":"))
    print(f"archived {archive}")

    n_num = sum(1 for r in rows.values() for v in r.values() if isinstance(v, int))
    print(f"wrote {args.out}: date={today} attractions={len(rows)} times={len(times)} "
          f"numeric_cells={n_num} mapped_values={len(value_map)}")
    # 検証: 印刷「平均」行と自前計算の平均（数値セルの単純平均を四捨五入）を照合
    ok = ng = 0
    for name, pv in sorted(printed_avg.items()):
        vals = [v for v in rows.get(name, {}).values() if isinstance(v, int)]
        if not vals:
            print(f"  avg-check {name}: printed={pv} but no numeric cells")
            ng += 1
            continue
        mine = round(sum(vals) / len(vals))
        mark = "OK" if mine == pv else "DIFF"
        if mine == pv:
            ok += 1
        else:
            ng += 1
        print(f"  avg-check {name}: printed={pv} computed={mine} (n={len(vals)}) {mark}")
    print(f"avg-check: {ok} match, {ng} diff")
    return 0


if __name__ == "__main__":
    sys.exit(main())
