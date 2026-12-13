// PDF → 依閱讀順序排列的「行」與插圖。文字層優先；沒有文字層的頁面改用 OCR。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import './canvas-globals.js';
import { createCanvas } from '@napi-rs/canvas';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { createWorker } from 'tesseract.js';
import { norm, isCjk, isStructural, isFrame, answerIn, fixRadicals } from './parser.js';
import { DATA_DIR } from './db.js';

const require = createRequire(import.meta.url);
const PDFJS = path.dirname(require.resolve('pdfjs-dist/package.json')).replace(/\\/g, '/');
const { OPS, Util } = pdfjs;

export async function openPdf(buf, opts = {}) {
  try {
    return await pdfjs.getDocument({
      data: new Uint8Array(buf), verbosity: 0, isEvalSupported: false, ...opts,
      cMapUrl: `${PDFJS}/cmaps/`, cMapPacked: true, standardFontDataUrl: `${PDFJS}/standard_fonts/`,
    }).promise;
  } catch (e) {
    if (e.name === 'PasswordException') throw new Error('此 PDF 設有開啟密碼，請先解除密碼再上傳');
    throw new Error('無法讀取 PDF，檔案可能損毀或格式不正確');
  }
}

async function renderPage(page, scale) {
  const vp = page.getViewport({ scale });
  const canvas = createCanvas(Math.ceil(vp.width), Math.ceil(vp.height));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  return canvas;
}

// 追蹤繪圖矩陣，取得每張圖片在頁面上的位置
function imageBoxes(ops, vp) {
  const boxes = [];
  const stack = [];
  let m = vp.transform;
  ops.fnArray.forEach((fn, i) => {
    const a = ops.argsArray[i];
    if (fn === OPS.save) stack.push(m);
    else if (fn === OPS.restore) m = stack.pop() || vp.transform;
    else if (fn === OPS.transform) m = Util.transform(m, a);
    else if (fn === OPS.paintFormXObjectBegin) { stack.push(m); if (a?.[0]) m = Util.transform(m, a[0]); }
    else if (fn === OPS.paintFormXObjectEnd) m = stack.pop() || vp.transform;
    else if (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject || fn === OPS.paintImageMaskXObject) {
      const pts = [[0, 0], [1, 0], [0, 1], [1, 1]].map((p) => Util.applyTransform(p, m));
      const xs = pts.map((p) => p[0]); const ys = pts.map((p) => p[1]);
      const b = { x: Math.max(0, Math.min(...xs)), y: Math.max(0, Math.min(...ys)) };
      b.w = Math.min(vp.width, Math.max(...xs)) - b.x;
      b.h = Math.min(vp.height, Math.max(...ys)) - b.y;
      boxes.push(b);
    }
  });
  // 同一張圖常被切成多條，合併相接的區塊
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]; const b = boxes[j];
      if (a.x < b.x + b.w + 2 && b.x < a.x + a.w + 2 && a.y < b.y + b.h + 2 && b.y < a.y + a.h + 2) {
        const x = Math.min(a.x, b.x); const y = Math.min(a.y, b.y);
        boxes[i] = { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
        boxes.splice(j, 1); j = i;
      }
    }
  }
  return boxes;
}

// 找出雙欄版面的中縫；沒有則回傳 null
export function findGutter(items, width, hint) {
  const rows = new Map();
  for (const it of items) {
    const k = Math.round(it.y / 6);
    if (!rows.has(k)) rows.set(k, []);
    rows.get(k).push(it);
  }
  const list = [...rows.values()];
  if (list.length < 8) { // 末頁題目很少時沿用前面頁面的中縫
    const clear = hint && items.filter((i) => i.x < hint && i.x + i.w > hint).length <= 2; // 容許置中的頁首頁尾
    return clear && items.some((i) => i.x >= hint) ? hint : null;
  }
  let best = null;
  for (let x = width * 0.42; x <= width * 0.58; x += 3) {
    let cross = 0; let left = 0; let right = 0; let both = 0;
    for (const r of list) {
      const l = r.filter((i) => i.x + i.w <= x); const g = r.filter((i) => i.x >= x);
      if (l.length + g.length < r.length) cross++;
      else if (l.length && g.length) {
        const gap = Math.min(...g.map((i) => i.x)) - Math.max(...l.map((i) => i.x + i.w));
        if (gap < 9) cross++; else both++;
      }
      if (l.length) left++;
      if (g.length) right++;
    }
    const n = list.length;
    if (cross <= n * 0.08 && left >= n * 0.4 && right >= n * 0.4 && both >= n * 0.25 && (!best || cross < best.cross)) best = { x, cross };
  }
  return best?.x ?? null;
}

const MARK_ONLY = /^\s*\(?\s*[A-D]\s*[).]\s*$/;

// 較小且偏移的字 → Unicode 上下標（x² 、H₂O）；無法對應的字元維持原樣，交由教師校對
const SUP = Object.fromEntries([...'0123456789+-=()n'].map((c, i) => [c, [...'⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁿ'][i]]));
const SUB = Object.fromEntries([...'0123456789+-=()'].map((c, i) => [c, [...'₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎'][i]]));
function script(it, base) {
  const d = base.y - it.y;
  if (Math.abs(d) < base.h * 0.1) return it.str;
  it.script = true;
  const map = d > 0 ? SUP : SUB;
  return [...it.str].every((c) => map[c]) ? [...it.str].map((c) => map[c]).join('') : it.str;
}

function makeLine(items, page, col) {
  items.sort((a, b) => a.x - b.x);
  const h = Math.max(...items.map((i) => i.h));
  const mono = items.filter((i) => i.mono);
  const len = (l) => l.reduce((n, i) => n + i.str.length, 0);
  const isMono = len(mono) > len(items) * 0.5 || (items[0].mono && /^\s*(#|\/\/|\/\*|--)/.test(items[0].str));
  const cw = mono.length ? mono.reduce((s, i) => s + i.w, 0) / mono.reduce((s, i) => s + [...i.str].reduce((n, c) => n + (isCjk(c) ? 2 : 1), 0), 0) : h * 0.5;
  const base = items.find((i) => i.h >= h * 0.95);
  let text = ''; let end = null; const segs = [];
  for (const it of items) {
    if (end !== null) {
      const gap = it.x - end;
      if (isMono) text += ' '.repeat(Math.max(0, Math.round(gap / cw)));
      else if (gap > h * 1.8) { text += '  '; segs.push({ x: it.x, text: '' }); }
      else if (gap > h * (isCjk(text.at(-1)) && isCjk(it.str[0]) ? 0.6 : 0.15) && !/\s$/.test(text) && !/^\s/.test(it.str)) text += ' ';
    }
    if (!segs.length) segs.push({ x: it.x, text: '' });
    const s = segs.at(-1);
    if (!isMono && it.h < h * 0.8) it.str = script(it, base);
    s.text += (s.text && text.endsWith(' ') && !s.text.endsWith(' ') ? ' ' : '') + it.str;
    text += it.str;
    end = it.x + it.w;
  }
  return { page, col, x: items[0].x, y: base.y, h, right: end, text: text.replace(/\s+$/, ''), segs, mono: isMono, cw, script: items.some((i) => i.script) };
}

function buildLines(items, page, col) {
  const groups = [];
  for (const it of [...items].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const g = groups.slice(-3).find((r) => Math.abs(r.y - it.y) < 0.45 * Math.max(r.h, it.h));
    if (g) { g.items.push(it); if (it.h > g.h) { g.h = it.h; g.y = it.y; } } else groups.push({ y: it.y, h: it.h, items: [it] });
  }
  const out = [];
  for (const g of groups) {
    g.items.sort((a, b) => a.x - b.x);
    // 「(A) 等寬程式碼」拆成選項標記行＋程式碼行，保留縮排
    const first = g.items.findIndex((_, i) => MARK_ONLY.test(norm(g.items.slice(0, i + 1).map((t) => t.str).join(''))));
    const rest = g.items.slice(first + 1);
    if (first >= 0 && rest.length && rest.every((i) => i.mono) && !/\([B-D]\)/.test(norm(rest.map((i) => i.str).join('')))) {
      out.push(makeLine(g.items.slice(0, first + 1), page, col), makeLine(rest, page, col));
    } else out.push(makeLine(g.items, page, col));
  }
  return out;
}

// 重複出現在多數頁面同一高度的文字（頁首、頁尾、浮水印網址）
function dropFurniture(pages) {
  const key = (l) => norm(l.text).replace(/\s+/g, '').replace(/\d+/g, '#');
  const seen = new Map();
  for (const p of pages) {
    const keys = new Set(p.lines.map((l) => `${key(l)}@${Math.round(l.y / 12)}`));
    for (const k of keys) seen.set(k, (seen.get(k) || 0) + 1);
  }
  const min = pages.length <= 4 ? 2 : Math.max(3, pages.length * 0.3);
  const common = (l) => [-1, 0, 1].reduce((n, d) => n + (seen.get(`${key(l)}@${Math.round(l.y / 12) + d}`) || 0), 0) >= min;
  const texts = new Set();
  for (const p of pages) {
    const edge = (l) => l.y < p.height * 0.12 || l.y > p.height * 0.88;
    p.lines = p.lines.filter((l) => {
      if (!l.mono && !isStructural(l.text) && common(l) && edge(l)) { texts.add(key(l)); return false; }
      return !(edge(l) && /^[-–—\s第頁]*\d{1,4}[-–—\s頁]*$/.test(norm(l.text)) && l.y > p.height * 0.9);
    });
  }
  // 頁尾有時與正文黏在同一行
  for (const t of texts) {
    if (t.length < 10) continue;
    const re = new RegExp([...t].map((c) => (c === '#' ? '\\d+' : c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('\\s*'), 'gi');
    for (const p of pages) for (const l of p.lines) if (l.text.length >= t.length) { l.text = l.text.replace(re, '').trimEnd(); for (const s of l.segs) s.text = s.text.replace(re, ''); }
    for (const p of pages) p.lines = p.lines.filter((l) => l.text.trim());
  }
}

let ocrQueue = Promise.resolve();
async function makeOcr() {
  const dir = path.join(DATA_DIR, 'tessdata');
  fs.mkdirSync(dir, { recursive: true });
  for (const lang of ['chi_tra', 'eng']) {
    const root = path.dirname(require.resolve(`@tesseract.js-data/${lang}/package.json`));
    const dst = path.join(dir, `${lang}.traineddata.gz`);
    if (!fs.existsSync(dst)) fs.copyFileSync(path.join(root, '4.0.0_best_int', `${lang}.traineddata.gz`), dst);
  }
  return createWorker(['chi_tra', 'eng'], 1, { langPath: dir, cachePath: dir, gzip: true, errorHandler: () => {} });
}

const OCR_SCALE = 2.5;
async function ocrLines(worker, png, n) {
  const scale = OCR_SCALE;
  const { data } = await worker.recognize(png, {}, { blocks: true });
  const lines = [];
  for (const b of data.blocks || []) for (const p of b.paragraphs) for (const l of p.lines) {
    const text = l.text.trim().replace(/(?<=[\u3000-\u9fff\uff00-\uffef])\s+(?=[\u3000-\u9fff\uff00-\uffef])/g, '')
      .replace(/(?<=[\u3000-\u9fff])\s*([?,:;])\s*/g, (m, c) => ({ '?': '？', ',': '，', ':': '：', ';': '；' })[c]);
    if (!text) continue;
    const { x0, y0, x1, y1 } = l.bbox;
    const x = x0 / scale;
    lines.push({ page: n, col: 0, x, y: y1 / scale, h: (y1 - y0) / scale, right: x1 / scale, text, segs: [{ x, text }], mono: false, cw: 6, ocr: true, conf: l.confidence });
  }
  return lines.sort((a, b) => a.y - b.y);
}

// 有些翻譯過的 PDF 把原文以完全透明的文字藏在譯文底下；只留下看得見的文字。
// 依內容串流順序比對「繪圖指令」與「文字項目」，回傳要捨棄的文字項目。
function hiddenItems(ops, content) {
  const glyphs = []; const stack = []; let alpha = 1; let hidden = false; let shown = false;
  ops.fnArray.forEach((fn, i) => {
    const a = ops.argsArray[i];
    if (fn === OPS.save || fn === OPS.paintFormXObjectBegin) stack.push(alpha);
    else if (fn === OPS.restore || fn === OPS.paintFormXObjectEnd) alpha = stack.pop() ?? 1;
    else if (fn === OPS.setGState) { for (const [k, v] of a[0]) if (k === 'ca') alpha = v; } else if (fn === OPS.showText) {
      for (const g of a[0]) if (g?.unicode?.trim()) { for (const c of g.unicode.replace(/\s/g, '')) glyphs.push([c, alpha < 0.02]); if (alpha < 0.02) hidden = true; else shown = true; }
    }
  });
  if (!hidden || !shown) return null; // 整頁都透明時（例如掃描檔附的辨識文字）照常使用
  const text = glyphs.map((g) => g[0]).join(''); const index = []; glyphs.forEach((g, k) => { for (let c = 0; c < g[0].length; c++) index.push(k); });
  const drop = new Set(); let at = 0;
  content.items.forEach((it) => {
    const s = (it.str || '').replace(/\s/g, '');
    if (!s) return;
    const p = text.indexOf(s, at);
    if (p < 0) return;
    at = p + s.length;
    if (glyphs[index[p]][1]) drop.add(it);
  });
  return drop;
}

// 大型題本若一次開著處理完，圖片與字型會累積到數 GB；每處理幾頁就關閉重開，釋放記憶體
const REOPEN = 40;
const load = (src, opts) => openPdf(typeof src === 'string' ? fs.readFileSync(src) : src, opts);
// 圖片在背景解碼，必須等它到齊再清理頁面，否則會一直留在記憶體
async function release(page, ops) {
  const ids = new Set(ops.fnArray.flatMap((f, i) => (f === OPS.paintImageXObject ? [ops.argsArray[i][0]] : [])));
  let timer;
  await Promise.race([
    Promise.all([...ids].map((id) => new Promise((r) => { (id.startsWith('g_') ? page.commonObjs : page.objs).get(id, r); }))),
    new Promise((r) => { timer = setTimeout(r, 15000); }),
  ]);
  clearTimeout(timer); // 計時器會連帶保留整頁資料
  page.cleanup();
  if (globalThis.gc && process.memoryUsage().arrayBuffers > 60e6) globalThis.gc();
}
function pager(src) {
  let doc = null; let used = 0; let opts;
  const close = async () => { const d = doc; doc = null; used = 0; if (d) await d.destroy(); globalThis.gc?.(); };
  return {
    close,
    open: async () => (doc ??= await load(src, opts)),
    // 超過此像素數的圖片不解碼（傳 -1 取消限制），下次開啟時生效
    limit: async (maxImageSize) => { await close(); opts = { maxImageSize }; },
    async page(n) {
      if (used >= REOPEN) await close();
      doc ??= await load(src, opts);
      used++;
      return doc.getPage(n);
    },
  };
}

/** 回傳 { total, lines, images:Map(key→PNG Buffer) }；lines 內含 {image:key} 的插圖行 */
export async function extractPdf(src, { from = 1, to = Infinity, onProgress = () => {} } = {}) {
  const pdf = pager(src); // 檔案路徑或 Buffer
  const total = (await pdf.open()).numPages;
  const last = Math.min(to, total);
  if (from > last) { await pdf.close(); throw new Error(`頁碼範圍不正確，此 PDF 共 ${total} 頁`); }
  const pages = []; const images = new Map();
  const bgPages = []; let skipBg = false;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'quiz-ocr-'));
  let worker = null; let unlock = null; let ocrPages = 0; let ocrFailed = 0;
  const needOcr = async () => {
    if (worker) return worker;
    // 一次只跑一份 OCR，避免記憶體不足
    const prev = ocrQueue; ocrQueue = new Promise((r) => { unlock = r; });
    await prev;
    worker = await makeOcr();
    return worker;
  };
  try {
    for (let n = from; n <= last; n++) {
      const page = await pdf.page(n);
      const vp = page.getViewport({ scale: 1 });
      const content = await page.getTextContent({ disableNormalization: true });
      const ops = await page.getOperatorList();
      const drop = hiddenItems(ops, content);
      for (const it of content.items) if (it.str) it.str = pdfjs.normalizeUnicode(it.str);
      const fonts = {};
      const monoFont = (f) => {
        if (!(f in fonts)) {
          let name = '';
          try { name = page.commonObjs.get(f)?.name || ''; } catch { /* 字型未載入 */ }
          // 細明體等中文字型也標示為等寬，不能當成程式碼
          const cjk = /ming|sung|song|kai|hei|gothic|明|黑|楷|宋/i.test(name) || content.items.some((i) => i.fontName === f && /[\u2e80-\u9fff]/.test(i.str || ''));
          fonts[f] = !cjk && (content.styles[f]?.fontFamily === 'monospace' || /mono|consol|courier|menlo|code/i.test(name));
        }
        return fonts[f];
      };
      const items = [];
      for (const it of content.items) {
        if (!it.str?.trim() || drop?.has(it)) continue;
        const t = Util.transform(vp.transform, it.transform);
        if (Math.abs(Math.atan2(t[1], t[0])) > 0.1) continue; // 斜向浮水印
        const h = Math.hypot(t[2], t[3]);
        const x = t[4]; const y = t[5];
        if (x < -5 || x > vp.width || y < 0 || y > vp.height + 5) continue;
        const lead = it.str.length - it.str.trimStart().length;
        items.push({ str: fixRadicals(it.str.trim()), x: x + (lead ? (lead / it.str.length) * it.width : 0), y, w: it.width * (it.str.trim().length / it.str.length), h, mono: monoFont(it.fontName) });
      }
      const chars = items.reduce((s, i) => s + i.str.length, 0);
      const boxes = imageBoxes(ops, vp).filter((b) => b.w > 24 && b.h > 18);
      const full = !skipBg && boxes.some((b) => b.w * b.h > vp.width * vp.height * 0.6);
      // 連續數頁都有文字又鋪滿同一張底圖（浮水印、信紙）：之後不再解碼底圖，大幅縮短時間
      if (!skipBg && full && chars >= 20) bgPages.push(Math.max(...ops.fnArray.map((fn, i) => (fn === OPS.paintImageXObject ? ops.argsArray[i][1] * ops.argsArray[i][2] : 0)))); else if (!skipBg) bgPages.length = 0;
      const rec = { n, height: vp.height, lines: [], boxes: full ? [] : boxes, ocr: false };
      if (skipBg && chars < 20) { await pdf.limit(-1); skipBg = false; bgPages.length = 0; n--; continue; } // 可能是掃描頁，改回完整模式重讀
      if (chars < 20 && (boxes.length || ops.fnArray.length > 40)) {
        rec.ocr = true; rec.boxes = []; ocrPages++;
        rec.png = path.join(tmp, `${n}.png`);
        fs.writeFileSync(rec.png, (await renderPage(page, OCR_SCALE)).toBuffer('image/png'));
      } else {
        const g = findGutter(items, vp.width, pages.findLast((p) => p.gutter)?.gutter);
        rec.lines = g ? [...buildLines(items.filter((i) => i.x < g), n, 0), ...buildLines(items.filter((i) => i.x >= g), n, 1)] : buildLines(items, n, 0);
        rec.gutter = g;
      }
      pages.push(rec);
      await release(page, ops);
      onProgress(Math.round(((n - from + 1) / (last - from + 1)) * 60), total);
      await new Promise(setImmediate);
      const size = Math.min(...bgPages);
      if (!skipBg && bgPages.length >= 4 && size > 1e6 && size === Math.max(...bgPages)) { await pdf.limit(size - 1); skipBg = true; }
    }
    await pdf.limit(-1);

    // PDF 關閉後才辨識文字，兩者不同時占用記憶體
    const scans = pages.filter((p) => p.png);
    for (const [i, p] of scans.entries()) {
      try { p.lines = await ocrLines(await needOcr(), p.png, p.n); } catch (e) { console.error('OCR 失敗', p.n, e); ocrFailed++; }
      onProgress(60 + Math.round(((i + 1) / scans.length) * 25), total);
    }

    dropFurniture(pages);
    // 各頁重複的圖（校徽、浮水印）不算題目插圖
    const boxCount = new Map();
    const bk = (b) => [b.x, b.y, b.w, b.h].map((v) => Math.round(v / 4)).join();
    for (const p of pages) for (const b of p.boxes) boxCount.set(bk(b), (boxCount.get(bk(b)) || 0) + 1);

    for (const p of pages) {
      p.boxes = p.boxes.filter((b) => boxCount.get(bk(b)) < 3 && !isFrame(b, p.lines));
      if (!p.boxes.length) continue;
      const page = await pdf.page(p.n);
      const canvas = await renderPage(page, 2);
      page.cleanup();
      for (const b of p.boxes) {
        const w = Math.round(b.w * 2); const h = Math.round(b.h * 2);
        const c = createCanvas(w, h);
        c.getContext('2d').drawImage(canvas, Math.round(b.x * 2), Math.round(b.y * 2), w, h, 0, 0, w, h);
        b.png = c.toBuffer('image/png');
      }
    }
    await pdf.close();
    onProgress(88, total);

    const lines = [];
    for (const p of pages) {
      if (p.boxes.length) {
        for (const b of p.boxes) {
          const key = crypto.randomBytes(16).toString('hex');
          const { png } = b;
          const col = p.gutter && b.x >= p.gutter ? 1 : 0;
          // 有些題本把答案印在圖片裡：辨識圖中文字，答案框轉成答案，不放進題目
          let leak = false;
          try {
            const { data } = await (await needOcr()).recognize(png);
            const found = data.text.split('\n').map(answerIn).find(Boolean);
            if (found) {
              const text = `Answer: ${found}`;
              const at = p.lines.findIndex((l) => l.col > col || (l.col === col && l.y > b.y));
              p.lines.splice(at < 0 ? p.lines.length : at, 0, { page: p.n, col, x: b.x, y: b.y, h: 10, right: b.x + 1, text, segs: [{ x: b.x, text }], mono: false, cw: 6 });
              continue;
            }
            leak = /answer|答案|正解|解答/i.test(data.text);
          } catch (e) { console.error('圖片文字檢查失敗', e.message); leak = true; }
          images.set(key, png);
          const beside = p.lines.filter((l) => l.col === col && l.y - l.h * 0.4 > b.y && l.y - l.h * 0.4 < b.y + b.h);
          const mark = beside.length === 1 && MARK_ONLY.test(norm(beside[0].text)) ? beside[0] : null;
          const img = { page: p.n, col, x: b.x, y: mark ? mark.y + 0.1 : b.y, h: 0, text: '', image: key, leak, side: !mark && beside.length > 0 };
          const at = p.lines.findIndex((l) => l.col > col || (l.col === col && l.y > img.y));
          if (at < 0) p.lines.push(img); else p.lines.splice(at, 0, img);
        }
      }
      lines.push(...p.lines);
    }
    return { total, lines, images, ocrPages, ocrFailed };
  } finally {
    if (worker) await worker.terminate().catch(() => {});
    unlock?.();
    await pdf.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
