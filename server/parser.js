// 將 PDF 的「行」切成題目：題號、題幹、A–D 選項、答案、頁碼與待校對原因

// 全形英數與括號轉半形（一對一，長度不變，索引可互相對應）
export function norm(s) {
  return s.replace(/[！-～]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/[\u3000\u00a0]/g, ' ')
    .replace(/[【〔]/g, '(').replace(/[】〕]/g, ')');
}
// Chrome 列印的 PDF 常把「二、用、頁」存成外觀相同的部首字元，還原成一般漢字才能搜尋與比對
const RADICALS = { '⻑': '長', '⻄': '西', '⻘': '青', '⻝': '食', '⻩': '黃', '⻣': '骨', '⻤': '鬼', '⻫': '齊', '⻭': '齒', '⻯': '龍', '⻲': '龜', '⻢': '馬', '⻋': '車', '⻁': '虎', '⻆': '角', '⻅': '見', '⻑': '長', '⻔': '門', '⻙': '韋', '⻚': '頁', '⻛': '風', '⻜': '飛', '⻥': '魚', '⻦': '鳥', '⻨': '麥', '⺠': '民', '⺟': '母', '⼾': '戶', '⻱': '龜', '⺫': '目' };
export const fixRadicals = (s) => s.replace(/[\u2e80-\u2fd5]/g, (c) => RADICALS[c] || c.normalize('NFKC'));
export const isCjk = (c) => !!c && /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef\u3000-\u303f]/.test(c);

const L = ['A', 'B', 'C', 'D'];
const OPT_START = /^\s*(?:\(\s*[A-H]\s*\)|[A-H]\s*[.):、]|[ⒶⒷⒸⒹ])/;
const INLINE_ANS = /\s*[（(【]\s*(?:correct\s+answer|正確答案|正解|答案)\s*[)）】]/i;
const ANS_LINE = /^\s*(?:[Cc](?:orrect|ORRECT)\s+)?(?:[Aa](?:nswers?|NSWERS?|ns|NS)|答案|正解|解答|正確答案)\s*[.:]?\s*\(?\s*([A-H](?:[\s,、&]*[A-H])*)\s*\)?(?![A-Za-z])/;
const KEY_TITLE = /^\s*\(?\s*(?:.{0,24}(?:答案|解答)\s*(?:頁|卷|欄|表|與解析)?|.{0,24}answer\s*(?:key|sheet)s?|answers)\s*\)?\s*:?\s*$/i;

const Q_STYLES = {
  explicit: [/^\s*(?:question\s*(?:no\.?)?\s*#?\s*|q\.?\s*)(\d{1,4})\b\s*[.:、)]?\s*/i, /^\s*(?:問題|題目|試題)\s*#?\s*(\d{1,4})(?!\d)\s*[.:、)]?\s*/, /^\s*第\s*(\d{1,4})\s*題\s*(?![到至~\-–])[.:、]?\s*/],
  bracket: [/^\s*\(\s*([A-D]?)\s*\)\s*(\d{1,3})\s*[.、:)](?!\d)\s*/, /^\s*\(\s+()\)\s*(\d{1,3})\s+(?=[^\d\s])/, /^\s*_{2,}\s*()(\d{1,3})\s*[.、]\s*/],
  plain: [/^\s*(\d{1,3})\s*[.、)]\s*(?!\d)/],
};

function qStart(text, styles) {
  const t = norm(text);
  for (const st of styles) for (const re of Q_STYLES[st]) {
    const m = t.match(re);
    if (m) return st === 'bracket' ? { no: +m[2], ans: m[1] || null, len: m[0].length, st } : { no: +m[1], ans: null, len: m[0].length, st };
  }
  return null;
}

// 題號、選項、答案行：即使每頁都出現也不能當成頁首頁尾刪除
export const isStructural = (text) => { const t = norm(text); return !!qStart(t, ['explicit', 'bracket', 'plain']) || OPT_START.test(t) || ANS_LINE.test(t); };

export const answerIn = (text) => norm(text).match(ANS_LINE)?.[1];
// 圖片範圍內壓著答案、題號或選項文字時，它是外框或底圖；截圖會把答案一併帶給學生，必須捨棄
export const isFrame = (b, lines) => lines.some((l) => !l.image && l.y > b.y && l.y - l.h < b.y + b.h && l.x < b.x + b.w && l.right > b.x && (isStructural(l.text) || INLINE_ANS.test(l.text)));

/** 解析答案頁，支援「1.A 2.B」「1-5 ABCDA」「題號列＋答案列」及單純連續字母 */
export function parseAnswerKey(text) {
  const key = {};
  let t = norm(text).replace(/[ⒶⒷⒸⒹ]/g, (c) => L['ⒶⒷⒸⒹ'.indexOf(c)]);
  const bare = t.replace(/[\s,、]/g, '').toUpperCase();
  if (/^[A-D]+$/.test(bare)) { [...bare].forEach((a, i) => { key[i + 1] = a; }); return key; }
  t = t.replace(/(\d{1,4})\s*[-~–—至到]\s*(\d{1,4})\s*題?\s*[:.]?\s*((?:[A-D][\s,、]*)+)(?![a-z])/g, (m, a, b, s) => {
    const ls = s.match(/[A-D]/g);
    if (ls.length !== b - a + 1) return m;
    ls.forEach((x, i) => { key[+a + i] = x; });
    return '\n';
  });
  const rows = t.split('\n').map((r) => r.replace(/^\s*(?:題號|題|答案|解答|no\.?|ans(?:wer)?s?)\s*[:|]?\s*/i, '').replace(/\|/g, ' ').trim());
  for (let i = 0; i < rows.length - 1; i++) {
    const nums = rows[i].split(/\s+/); const ls = rows[i + 1].split(/\s+/).map((s) => s.replace(/[()]/g, ''));
    if (nums.length >= 2 && nums.every((n) => /^\d{1,4}$/.test(n)) && ls.length === nums.length && ls.every((x) => /^[A-D]$/.test(x))) {
      nums.forEach((n, k) => { key[+n] = ls[k]; });
      rows[i] = rows[i + 1] = '';
    }
  }
  for (const m of rows.join('\n').matchAll(/(?<![\d.])(\d{1,4})\s*[.、:)]?\s*\(?\s*([A-D])\s*\)?(?![A-Za-z])/g)) key[+m[1]] ??= m[2];
  return key;
}

// 連續等寬行合成程式碼區塊，以最左側為基準還原縮排
function codeBlock(ls) {
  const x0 = Math.min(...ls.map((l) => l.x));
  const pitch = Math.min(...ls.slice(1).map((l, i) => (l.page === ls[i].page ? l.y - ls[i].y : Infinity)).filter((d) => d > 0));
  const out = [];
  ls.forEach((l, i) => {
    if (i && l.page === ls[i - 1].page && Number.isFinite(pitch)) {
      const blank = Math.min(3, Math.round((l.y - ls[i - 1].y) / pitch) - 1);
      for (let k = 0; k < blank; k++) out.push('');
    }
    out.push(' '.repeat(Math.max(0, Math.round((l.x - x0) / l.cw))) + l.text);
  });
  return '```\n' + out.join('\n') + '\n```';
}

const aligned = (a, b) => a.segs?.length >= 2 && a.segs.length === b.segs?.length && a.segs.every((s, i) => Math.abs(s.x - b.segs[i].x) < Math.max(40, a.h * 3));

// OCR 常把「(C)」看成「(CO」「(0O」「(O」；前一個選項是 B、下一個是 D 時才修正
export function repairOcr(ls, flags) {
  const mark = (l) => norm(l?.text || '').match(/^\s*\(?\s*([A-D])\s*[).]/)?.[1];
  return ls.map((l, i) => {
    if (!l.ocr || mark(l)) return l;
    const t = norm(l.text);
    if (!/^\s*\(\s*[CO0Q©G]/.test(t)) return l;
    const before = ls.slice(0, i).map(mark).filter(Boolean).at(-1); const after = ls.slice(i + 1).map(mark).find(Boolean);
    if (before !== 'B' || after !== 'D') return l;
    flags.guess = 'C';
    return { ...l, text: `(C) ${t.replace(/^\s*\(\s*[CO0Q©G]\s*[O0)]?\s*/, '')}` };
  });
}

function compose(ls, flags) {
  ls = repairOcr(ls, flags);
  let out = ''; let prev = null;
  // 與文字並排的插圖視為題幹附圖，放在第一個選項之前
  const side = ls.filter((l) => l.side);
  ls = ls.filter((l) => !l.side);
  const put = (s) => { out += (out ? '\n' : '') + s; };
  if ([...ls, ...side].some((l) => l.leak)) flags.leak = true;
  const flushSide = () => { while (side.length) { put(`![圖片](img:${side.shift().image})`); flags.image = true; } };
  for (let i = 0; i < ls.length; i++) {
    const l = ls[i];
    if (l.script) flags.script = true;
    if (l.ocr) flags.ocr = true;
    const opt = !l.image && !l.mono && OPT_START.test(norm(l.text));
    if (opt) flushSide();
    if (l.image) { put(`![圖片](img:${l.image})`); flags.image = true; prev = null; continue; }
    if (l.mono) {
      let j = i; while (ls[j + 1]?.mono) j++;
      put(codeBlock(ls.slice(i, j + 1))); flags.code = true; i = j; prev = null; continue;
    }
    if (!opt && ls[i + 1] && aligned(l, ls[i + 1]) && !OPT_START.test(norm(ls[i + 1].text))) {
      let j = i; while (ls[j + 1] && aligned(l, ls[j + 1]) && !OPT_START.test(norm(ls[j + 1].text))) j++;
      const rows = ls.slice(i, j + 1).map((r) => `| ${r.segs.map((s) => s.text.trim().replace(/\|/g, '\\|')).join(' | ')} |`);
      rows.splice(1, 0, `|${' --- |'.repeat(l.segs.length)}`);
      put(rows.join('\n')); flags.table = true; i = j; prev = null; continue;
    }
    const text = l.text.trim();
    // 下一個詞放不進上一行 → 是自動換行，接回同一段
    const word = text.match(/^[\x21-\x7e’“”]+/)?.[0].length ?? 2;
    const full = prev && prev.right + (word * 0.5 + 2) * prev.h >= prev.colRight;
    if (prev && full && !opt) out += (isCjk(out.at(-1)) && isCjk(text[0]) ? '' : /[-‐]$/.test(out) && /^[a-z]/.test(text) ? '' : ' ') + text;
    else put(text);
    prev = l;
  }
  flushSide();
  return out;
}

const maskCode = (s) => s.replace(/```[\s\S]*?```/g, (m) => '\0'.repeat(m.length)).replace(/!\[.*?\]\(img:\w+\)/g, (m) => '\0'.repeat(m.length));

/** 找出選項標記並切開題幹與選項 */
export function splitOptions(body) {
  const t = norm(maskCode(body));
  const scan = (re) => [...t.matchAll(re)].map((m) => {
    const g = m[2]; const letter = 'ⒶⒷⒸⒹ'.includes(g) ? L['ⒶⒷⒸⒹ'.indexOf(g)] : g;
    return { letter, pos: m.index + m[1].length, end: m.index + m[0].length, bol: /(^|\n)\s*$/.test(t.slice(0, m.index + m[1].length)) };
  });
  const sets = [scan(/()\(\s*([A-H])\s*\)\s*/g), scan(/((?:^|\n)\s*)([A-H])\s*[.):、]\s*/g), scan(/((?:^|[\s;,。!?)])\s*)([A-H])\s*[.)、]\s*/g), scan(/()([ⒶⒷⒸⒹ])\s*/g)];
  let best = null;
  for (const marks of sets) {
    const starts = marks.filter((m) => m.letter === 'A');
    for (const s of starts.length ? starts : [null]) {
      const chain = {}; let pos = -1;
      if (s) { chain.A = s; pos = s.pos; }
      for (const k of s ? L.slice(1) : L) {
        const m = marks.find((c) => c.letter === k && c.pos > pos);
        if (m) { chain[k] = m; pos = m.pos; }
      }
      const list = Object.values(chain);
      const score = list.length * 10 + list.filter((m) => m.bol).length;
      if (list.length >= 2 && (!best || score >= best.score)) {
        const extra = marks.find((c) => c.letter === 'E' && c.pos > pos && chain.D);
        best = { score, chain, list, extra };
      }
    }
  }
  if (!best) return { stem: body.trim(), opts: {}, extra: '' };
  const { list, extra, chain } = best;
  const opts = {};
  list.forEach((m, i) => { opts[m.letter] = body.slice(m.end, list[i + 1]?.pos ?? extra?.pos ?? body.length).trim().replace(/\s*[；;]$/, ''); });
  return { stem: body.slice(0, list[0].pos).trim(), opts, extra: extra ? body.slice(extra.pos).trim() : '', found: Object.keys(chain) };
}

export function findIssues(q, flags = {}) {
  const issues = [];
  const bad = (msg) => issues.push({ level: 'error', msg });
  const hint = (msg) => issues.push({ level: 'hint', msg });
  const bare = q.stem.replace(/\s/g, '');
  if (!bare) bad('題幹空白');
  else if (bare.length < 4) bad('題幹過短，可能不完整');
  const missing = L.filter((k) => !q[`opt_${k.toLowerCase()}`].trim());
  if (missing.length) bad(`缺少選項 ${missing.join('、')}`);
  if (flags.extra) bad('原題超過四個選項');
  if (flags.multi) bad(`原題標示多個答案（${flags.multi}）`);
  if (flags.conflict) bad(`答案標示不一致（${flags.conflict}）`);
  if (flags.duplicate) bad('題號重複');
  const all = [q.stem, q.opt_a, q.opt_b, q.opt_c, q.opt_d].join('\n');
  if (/[\ufffd\ue000-\uf8ff]/.test(all)) bad('含無法辨識的字元');
  if (flags.guess) bad(`選項 ${flags.guess} 的標記由 OCR 推測，請確認`);
  if (flags.ocr) hint('由 OCR 辨識，請逐字對照');
  if (flags.leak) bad('圖片疑似含有答案文字，請確認後再發布');
  if (flags.image) hint('含圖片，請確認位置');
  else if (/(?:[上下左右附]|如)圖|圖\s*[(（]?[一二三四五六七八九\d]|\bexhibit\b|\b(?:figure|diagram) (?:below|above)/i.test(q.stem)) bad('題幹提到圖片但未擷取到，可用框選擷取');
  if (flags.table) hint('含表格，請確認欄位');
  if (flags.script) hint('可能含上下標或公式，請對照');
  if (!q.answer && !flags.multi && !flags.conflict) hint('未擷取到答案');
  return issues;
}

/** lines → { questions, key } */
export function parseLines(lines) {
  // 各頁各欄正文的右緣，用來判斷自動換行
  const right = {};
  for (const l of lines) if (!l.image) { const k = `${l.page}:${l.col}`; right[k] = Math.max(right[k] || 0, l.right); }
  const global = Math.max(0, ...Object.values(right));
  for (const l of lines) if (!l.image) l.colRight = l.col === 0 && right[`${l.page}:1`] ? right[`${l.page}:0`] : Math.max(right[`${l.page}:${l.col}`], global * 0.85);

  const count = (st) => lines.filter((l) => !l.image && !l.mono && qStart(l.text, [st])).length;
  const styles = count('explicit') >= 2 ? ['explicit'] : count('bracket') >= 2 ? ['bracket', 'plain'] : count('explicit') ? ['explicit', 'plain'] : ['bracket', 'plain'];

  const raw = []; let key = {};
  let cur = null; let group = null; let qx = null; let lastNo = 0;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.image || l.mono) { (cur ? cur.lines : group?.lines)?.push(l); continue; }
    const t = norm(l.text);
    if (KEY_TITLE.test(t) && t.trim().length < 34) {
      const rest = lines.slice(i + 1).filter((r) => !r.image);
      const k = parseAnswerKey(rest.map((r) => r.text).join('\n'));
      const n = Object.keys(k).length;
      const hasOptions = rest.filter((r) => /^\s*\(?\s*A\s*[).]/.test(norm(r.text)) && !/\d/.test(r.text)).length;
      if (n >= 1 && hasOptions < Math.max(1, n * 0.3)) { key = k; break; }
    }
    const g = t.match(/^\s*第?\s*(\d{1,3})\s*[-~–至到]\s*第?\s*(\d{1,3})\s*題?.{0,30}(?:題組|回答|閱讀|依據|根據)/);
    if (g) { group = { from: +g[1], to: +g[2], lines: [] }; cur = null; continue; }
    const s = qStart(l.text, styles);
    if (s) {
      const hasOpt = cur?.lines.some((x) => !x.image && OPT_START.test(norm(x.text)) || /\(\s*D\s*\)/.test(norm(x.text)));
      const ok = s.st === 'explicit' || s.st === 'bracket' ? s.no !== lastNo || !cur
        : !cur && !raw.length ? true
        : s.no === lastNo + 1 ? hasOpt || cur === null || Math.abs(l.x - qx) < 6
        : hasOpt && s.no > lastNo && s.no <= lastNo + 4 && (qx === null || Math.abs(l.x - qx) < 12);
      if (ok) {
        const text = l.text.slice(s.len);
        cur = { no: s.no, page: l.page, ans: s.ans, lines: text.trim() ? [{ ...l, text, segs: [] }] : [], after: [], answered: null,
          group: group && s.no >= group.from && s.no <= group.to ? group : null };
        raw.push(cur); lastNo = s.no; qx = l.x;
        continue;
      }
    }
    if (!cur) { group?.lines.push(l); continue; }
    const a = t.match(ANS_LINE);
    if (a) { cur.answered = [...new Set(a[1].toUpperCase().match(/[A-H]/g))]; const rest = l.text.slice(a[0].length).trim(); if (rest) cur.after.push(rest); continue; }
    if (/^\s*[一二三四五六七八九十]+\s*[、.].{0,40}題/.test(t) && cur.lines.length > 2) { cur = null; group = null; continue; }
    if (cur.answered) {
      // 答案行偶爾浮在選項之間，後面仍是選項時繼續收
      const m = t.match(/^\s*\(?([B-D])[).]/);
      if (m && !cur.lines.some((x) => new RegExp(`^\\s*\\(?${m[1]}[).]`).test(norm(x.text || '')))) cur.lines.push(l); else cur.after.push(l.text);
      continue;
    }
    cur.lines.push(l);
  }

  const seen = new Set();
  const questions = raw.map((r) => {
    const flags = {};
    const body = compose(r.lines, flags);
    const { stem, opts, extra } = splitOptions(body);
    const found = new Set();
    if (r.ans) found.add(r.ans);
    for (const a of r.answered || []) found.add(a);
    if (r.answered?.length > 1) flags.multi = r.answered.join('、');
    const inline = [];
    for (const k of L) if (opts[k] && INLINE_ANS.test(opts[k])) { opts[k] = opts[k].replace(INLINE_ANS, '').trim(); inline.push(k); found.add(k); }
    if (inline.length > 1) flags.multi ||= inline.join('、');
    if (key[r.no]) found.add(key[r.no]);
    const list = [...found];
    if (list.length > 1 && !flags.multi) flags.conflict = list.join('／');
    if (list.length === 1 && !L.includes(list[0])) flags.multi = list[0];
    if (extra) flags.extra = true;
    if (seen.has(r.no)) flags.duplicate = true;
    seen.add(r.no);
    const prefix = r.group?.lines.length ? compose(r.group.lines, flags) + '\n\n' : '';
    const q = {
      source_no: r.no, source_page: r.page, stem: prefix + stem.replace(INLINE_ANS, ''),
      opt_a: opts.A || '', opt_b: opts.B || '', opt_c: opts.C || '', opt_d: opts.D || '',
      answer: list.length === 1 && L.includes(list[0]) ? list[0] : null,
      note: [extra && `原題其他選項：\n${extra}`, r.after.length && `原題附註：\n${r.after.join('\n')}`].filter(Boolean).join('\n\n'),
    };
    q.issues = findIssues(q, flags);
    return q;
  });
  return { questions, key };
}
