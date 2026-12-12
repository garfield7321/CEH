// 獨立子行程：PDF 解析或 OCR 若異常終止，不會拖垮網站本體，用完即釋放記憶體
import fs from 'node:fs';
import { extractPdf } from './pdf.js';
import { parseLines, parseAnswerKey } from './parser.js';

process.once('message', async ({ file, from, to }) => {
  let msg;
  try {
    const r = await extractPdf(fs.readFileSync(file), { from, to, onProgress: (progress, total) => process.send({ type: 'progress', progress, total }) });
    const { questions, key } = parseLines(r.lines);
    // 整份都是答案（沒有題目）時，直接以全文解析答案
    const answerKey = Object.keys(key).length || questions.some((q) => q.opt_a) ? key : parseAnswerKey(r.lines.map((l) => l.text).join('\n'));
    const used = new Set(questions.flatMap((q) => [...JSON.stringify(q).matchAll(/img:(\w+)/g)].map((m) => m[1])));
    const images = [...r.images].filter(([k]) => used.has(k)).map(([k, b]) => [k, b.toString('base64')]);
    msg = { type: 'done', total: r.total, questions, key: answerKey, images, ocrPages: r.ocrPages, ocrFailed: r.ocrFailed };
  } catch (e) {
    msg = { type: 'error', message: e.message };
  }
  process.send(msg, () => process.exit(0));
});
