import { fork } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { run, get, all, batch, blobToFile } from './db.js';

const WORKER = path.join(path.dirname(fileURLToPath(import.meta.url)), 'import-worker.js');
let queue = Promise.resolve();

export function startImport(pdfId, opts) {
  queue = queue.then(() => importPdf(pdfId, opts)).catch(async (e) => {
    console.error('匯入失敗', pdfId, e.message);
    await run(`UPDATE pdfs SET status='error', message=? WHERE id=?`, e.message || '匯入失敗', pdfId).catch(() => {});
  });
  return queue;
}

async function extract(blobId, opts, onProgress) {
  const file = path.join(os.tmpdir(), `pdfquiz-${crypto.randomUUID()}.pdf`);
  await blobToFile(blobId, file);
  return new Promise((ok, no) => {
    const child = fork(WORKER, { env: { ...process.env, MALLOC_ARENA_MAX: '2' }, execArgv: ['--expose-gc', '--max-old-space-size=200', '--max-semi-space-size=8'], stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
    const timer = setTimeout(() => { child.kill(); no(new Error('處理逾時，請指定較小的頁碼範圍再試')); }, 30 * 60 * 1000);
    child.on('message', (m) => {
      if (m.type === 'progress') onProgress(m.progress, m.total);
      else if (m.type === 'done') ok(m); else no(new Error(m.message));
    });
    child.on('error', no);
    child.on('exit', () => { clearTimeout(timer); fs.rm(file, { force: true }, () => {}); no(new Error('PDF 解析程序異常終止，請指定較小的頁碼範圍再試')); });
    child.send({ file, from: opts.from, to: opts.to });
  });
}

async function importPdf(pdfId, { from, to, answersFor }) {
  const pdf = await get('SELECT * FROM pdfs WHERE id=?', pdfId);
  if (!pdf) return;
  let last = 0;
  const r = await extract(pdf.blob_id, { from, to }, (p, total) => {
    if (p - last < 3) return;
    last = p;
    run('UPDATE pdfs SET progress=?, pages=? WHERE id=?', p, total, pdfId).catch(() => {});
  });
  // 匯入期間試卷可能已刪除
  const exam = await get('SELECT status FROM exams WHERE id=?', pdf.exam_id);
  if (!exam || !(await get('SELECT id FROM pdfs WHERE id=?', pdfId))) return;
  if (exam.status !== 'draft') throw new Error('試卷已發布，無法匯入題目');

  let message;
  if (answersFor) {
    const n = Object.keys(r.key).length;
    if (!n) throw new Error('找不到答案資料，可改用「貼上答案」');
    message = `擷取到 ${n} 個答案，套用至 ${await applyKey(pdf.exam_id, answersFor, r.key)} 題，請逐題確認`;
  } else {
    if (!r.questions.length) throw new Error(`未辨識到題目${r.ocrFailed ? '（OCR 執行失敗）' : ''}，可用「新增題目」搭配框選擷取自行建立`);
    for (const [key, b64] of r.images) {
      await batch([['INSERT INTO images(id,exam_id,mime) VALUES(?,?,?)', key, pdf.exam_id, 'image/png'],
        ['INSERT INTO blobs(id,seq,data) VALUES(?,0,?)', key, new Uint8Array(Buffer.from(b64, 'base64'))]]);
    }
    const stmts = r.questions.map((q) => [
      `INSERT INTO questions(exam_id,pdf_id,source_no,source_page,stem,opt_a,opt_b,opt_c,opt_d,answer,answer_source,issues,note)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      pdf.exam_id, pdfId, q.source_no, q.source_page, q.stem, q.opt_a, q.opt_b, q.opt_c, q.opt_d, q.answer, q.answer ? 'pdf' : '', JSON.stringify(q.issues), q.note]);
    for (let i = 0; i < stmts.length; i += 200) await batch(stmts.slice(i, i + 200));
    const bad = r.questions.filter((q) => q.issues.some((i) => i.level === 'error')).length;
    message = `擷取 ${r.questions.length} 題，其中 ${r.questions.filter((q) => q.answer).length} 題附答案`
      + (bad ? `，${bad} 題內容需修正` : '') + (r.ocrPages ? `；${r.ocrPages} 頁使用 OCR` : '') + (r.ocrFailed ? `，${r.ocrFailed} 頁辨識失敗` : '');
  }
  await run(`UPDATE pdfs SET status='done', progress=100, pages=?, message=? WHERE id=?`, r.total, message, pdfId);
}

/** 將答案表套用到指定 PDF 的題目（已校對的題目不覆寫） */
export async function applyKey(examId, pdfId, key) {
  const qs = await all('SELECT * FROM questions WHERE exam_id=? AND pdf_id=? AND reviewed=0', examId, pdfId);
  const stmts = [];
  for (const q of qs) {
    const a = key[q.source_no];
    if (!a) continue;
    const issues = JSON.parse(q.issues).filter((i) => !/答案/.test(i.msg));
    stmts.push([`UPDATE questions SET answer=?, answer_source='pdf', issues=? WHERE id=?`, a, JSON.stringify(issues), q.id]);
  }
  for (let i = 0; i < stmts.length; i += 200) await batch(stmts.slice(i, i + 200));
  return stmts.length;
}
