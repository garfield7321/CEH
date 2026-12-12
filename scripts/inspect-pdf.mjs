// 除錯用：node scripts/inspect-pdf.mjs 檔案.pdf [起頁] [迄頁]  → 印出擷取結果統計
import fs from 'node:fs';
import { extractPdf } from '../server/pdf.js';
import { parseLines } from '../server/parser.js';
const [f, a, b, full] = process.argv.slice(2);
console.time('extract');
const r = await extractPdf(fs.readFileSync(f), { from: +a || 1, to: +b || Infinity });
console.timeEnd('extract');
const { questions: qs, key } = parseLines(r.lines);
console.log({ pages: r.total, ocrPages: r.ocrPages, images: r.images.size, questions: qs.length, answers: qs.filter((q) => q.answer).length, key: Object.keys(key).length });
const c = {};
for (const q of qs) for (const i of q.issues) (c[i.msg] ??= []).push(q.source_no);
console.log(Object.fromEntries(Object.entries(c).map(([k, v]) => [k, v.length > 12 ? `${v.length} 題：${v.slice(0, 12)}…` : v.join()])));
if (full) console.log(JSON.stringify(qs, null, 1));
