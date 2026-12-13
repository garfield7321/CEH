import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'quiz-parser-'));
const { parseAnswerKey, splitOptions, parseLines, isFrame } = await import('../server/parser.js');
const { extractPdf } = await import('../server/pdf.js');
const fixture = async (f) => { const r = await extractPdf(fs.readFileSync(new URL(`./fixtures/${f}`, import.meta.url))); return { ...r, ...parseLines(r.lines) }; };
const errors = (q) => q.issues.filter((i) => i.level === 'error').map((i) => i.msg);

test('25 題 PDF：題號、頁碼、答案頁與缺漏偵測', async () => {
  const r = await fixture('quiz-25.pdf');
  assert.deepEqual(r.questions.map((q) => q.source_no), Array.from({ length: 25 }, (_, i) => i + 1));
  assert.equal(r.questions.map((q) => q.answer).join(''), 'ACBBCCBCDBBCCBDACDBACBABC');
  assert.equal(r.questions[4].source_page, 2);
  for (const q of r.questions) assert.deepEqual(errors(q), q.source_no === 23 ? ['缺少選項 C'] : []);
  assert.ok(!JSON.stringify(r.questions).includes('隨堂測驗題本'), '頁首不應混入題目');
});
test('程式碼縮排與換行、表格、圖片、上標', async () => {
  const { questions: q, images } = await fixture('quiz-25.pdf');
  assert.ok(q[3].stem.includes('```\ntotal = 0\nfor i in range(1, 6):\n    if i % 2 == 0:\n        total += i\n    else:\n        pass\nprint(total)\n```'));
  assert.ok(q[5].stem.includes('| 科目 | 平均 | 最高分 |\n| --- | --- | --- |\n| 國文 | 72 | 95 |'));
  const key = q[6].stem.match(/img:(\w{32})/)[1];
  assert.equal(images.get(key).subarray(1, 4).toString(), 'PNG');
  assert.ok(q[7].stem.includes('x² = 49'));
});
test('雙欄版面、題號前括號答案、選項同一行', async () => {
  const { questions: q } = await fixture('two-column.pdf');
  assert.equal(q.length, 18);
  assert.deepEqual([q[0].opt_a, q[0].opt_d, q[0].answer], ['DNS', 'DHCP', 'A']);
  assert.deepEqual([q[17].opt_a, q[17].opt_d, q[17].answer], ['<p>', '<table>', 'B']);
  for (const x of q) assert.deepEqual(errors(x), []);
});
test('掃描版 PDF 使用 OCR，且一律提示校對', async () => {
  const r = await fixture('scan-5.pdf');
  assert.equal(r.ocrPages, 1);
  assert.equal(r.questions.length, 5);
  assert.deepEqual([r.questions[3].opt_a, r.questions[3].opt_d], ['立即點擊連結確認', '撥打銀行官方電話查證']);
  for (const q of r.questions) assert.ok(q.issues.some((i) => i.msg.includes('OCR')));
});
test('答案頁格式', () => {
  assert.deepEqual(parseAnswerKey('1.A 2.(C) 3、Ｄ'), { 1: 'A', 2: 'C', 3: 'D' });
  assert.deepEqual(parseAnswerKey('1-5 ABCDA\n6~8 DDC'), { 1: 'A', 2: 'B', 3: 'C', 4: 'D', 5: 'A', 6: 'D', 7: 'D', 8: 'C' });
  assert.deepEqual(parseAnswerKey('題號 1 2 3\n答案 B C A'), { 1: 'B', 2: 'C', 3: 'A' });
  assert.deepEqual(parseAnswerKey('abcd ab'.toUpperCase()), { 1: 'A', 2: 'B', 3: 'C', 4: 'D', 5: 'A', 6: 'B' });
});
test('選項切割不受程式碼內的 (A) 影響', () => {
  const r = splitOptions('執行後為何？\n```\nprint("(A)")\n```\n(A) 1 (B) 2 (C) 3 (D) 4');
  assert.deepEqual(r.opts, { A: '1', B: '2', C: '3', D: '4' });
  assert.ok(r.stem.includes('print("(A)")'));
});
const L = (text, y) => ({ page: 1, col: 0, x: 60, y, h: 12, right: 200, text, segs: [{ x: 60, text }], mono: false, cw: 6 });
test('選項內的答案標記必須移除，矛盾或複選答案須標記', () => {
  const doc = ['Question #1', 'Which one is right?', 'A) one', 'B) two (Correct Answer)', 'C) three', 'D) four', 'Correct Answer: B',
    'Question #2', 'Pick the right item', 'A) one (Correct Answer)', 'B) two', 'C) three', 'D) four', 'Correct Answer: C',
    'Question #3', 'Choose two of them', 'A) one', 'B) two', 'C) three', 'D) four', 'E) five', 'Answer: A, B'];
  const { questions: q } = parseLines(doc.map((t, i) => L(t, i * 20)));
  assert.deepEqual([q[0].opt_b, q[0].answer, errors(q[0])], ['two', 'B', []]);
  assert.equal(q[1].answer, null); assert.match(errors(q[1]).join(), /不一致/);
  assert.equal(q[2].answer, null); assert.match(errors(q[2]).join(), /超過四個選項.*多個答案/);
});
test('框住答案文字的圖不得擷取給學生', () => {
  const box = { x: 50, y: 100, w: 300, h: 30 };
  assert.ok(isFrame(box, [L('Correct Answer: A', 120)]));
  assert.ok(isFrame(box, [L('two (Correct Answer)', 120)]));
  assert.ok(!isFrame(box, [L('Correct Answer: A', 200), L('圖一說明', 120)]));
});
test('翻譯版 PDF：略過透明的原文，選項以分號相連仍可切開', async () => {
  const page = ['/H gs BT /F 12 Tf 60 700 Td (Question #1 Hidden original text) Tj ET /V gs',
    'BT /F 12 Tf 60 700 Td (Question 1) Tj 0 -20 Td (Which protocol resolves names?) Tj 0 -20 Td (A\\) FTP; B\\) SMTP; C\\) DNS \\(Correct Answer\\)) Tj 0 -20 Td (D\\) SSH) Tj ET'].join('\n');
  const objs = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Count 1/Kids[3 0 R]>>',
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F 5 0 R>>/ExtGState<</H<</ca 0>>/V<</ca 1>>>>>>>>',
    `<</Length ${page.length}>>\nstream\n${page}\nendstream`, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>'];
  let pdf = '%PDF-1.4\n'; const at = objs.map((o, i) => { const p = pdf.length; pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; return p; });
  const x = pdf.length;
  pdf += `xref\n0 6\n0000000000 65535 f \n${at.map((p) => `${String(p).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<</Size 6/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`;
  const { questions: [q] } = parseLines((await extractPdf(Buffer.from(pdf))).lines);
  assert.deepEqual([q.stem, q.opt_a, q.opt_b, q.opt_c, q.opt_d, q.answer], ['Which protocol resolves names?', 'FTP', 'SMTP', 'DNS', 'SSH', 'C']);
});
test('中文題號「問題 #12」', () => {
  const { questions: q } = parseLines(['問題 1', '何者正確？', 'A) 甲', 'B) 乙', 'C) 丙', 'D) 丁', '正確答案：B  B', '問題 #2', '何者錯誤？', 'A) 甲', 'B) 乙', 'C) 丙', 'D) 丁', '正確答案：C'].map((t, i) => L(t, i * 20)));
  assert.deepEqual(q.map((x) => [x.source_no, x.answer, errors(x)]), [[1, 'B', []], [2, 'C', []]]);
});
