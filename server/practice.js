// 練習模式：學生自己選題，每題立即看到對錯。不需填寫姓名，伺服器也不留作答紀錄
import express from 'express';
import { all, get } from './db.js';
import { tooMany } from './auth.js';
import { LETTERS, fail, str, wrap, sample, parseRanges } from './util.js';

export const practice = express.Router();
const MAX = 200;
// 題庫為該試卷中已校對的題目
const READY = 'exam_id=? AND reviewed=1 AND answer IS NOT NULL';
const ORDER = 'ORDER BY pdf_id IS NULL, pdf_id, id';

async function open(req) {
  if (tooMany(`practice:${req.ip}`, 20000, 6e5)) fail(429, '請求過於頻繁，請稍後再試');
  const e = (await get(`SELECT * FROM exams WHERE practice_code=? AND practice!='off'`, String(req.params.code).toUpperCase())) || fail(404, '找不到這份練習，請確認代碼，或詢問老師是否已開放');
  if (e.practice === 'auto' && e.status === 'published') fail(403, '測驗進行中，練習暫停。請等測驗結束後再練習');
  return e;
}
practice.get('/practice/:code', wrap(async (req, res) => {
  const e = await open(req);
  const r = await get(`SELECT COUNT(*) n, MIN(source_no) a, MAX(source_no) b FROM questions WHERE ${READY}`, e.id);
  res.json({ title: e.title, total: r.n, from: r.a, to: r.b, max: MAX });
}));
practice.get('/practice/:code/list', wrap(async (req, res) => {
  const e = await open(req);
  const qs = await all(`SELECT id, source_no, stem FROM questions WHERE ${READY} ${ORDER}`, e.id);
  res.json(qs.map((q) => ({ id: q.id, no: q.source_no, text: q.stem.replace(/!\[.*?\]\(.*?\)/g, '［圖］').replace(/```/g, '').slice(0, 80) })));
}));
practice.post('/practice/:code/questions', wrap(async (req, res) => {
  const e = await open(req);
  const { ids, ranges, count, order } = req.body;
  let list = await all(`SELECT id, source_no FROM questions WHERE ${READY} ${ORDER}`, e.id);
  if (ids !== undefined) {
    if (!Array.isArray(ids) || ids.length > 5000) fail(400, '選題清單格式不正確');
    const by = new Map(list.map((q) => [q.id, q]));
    list = [...new Set(ids)].map((i) => by.get(i)).filter(Boolean);
  } else if (ranges) {
    const rs = parseRanges(str(ranges, 500, '題號範圍'));
    list = list.filter((q) => q.source_no !== null && rs.some(([a, b]) => q.source_no >= a && q.source_no <= b));
  }
  if (!list.length) fail(400, '沒有符合條件的題目，請調整範圍');
  const n = count === undefined ? MAX : Number.isInteger(count) && count > 0 ? Math.min(MAX, count) : fail(400, '題數須為正整數');
  const pick = (order === 'random' ? sample(list, n) : list.slice(0, n)).map((q) => q.id);
  const full = new Map((await all(`SELECT * FROM questions WHERE ${READY} AND id IN (${pick.map(() => '?').join(',')})`, e.id, ...pick)).map((q) => [q.id, q]));
  res.json({ questions: pick.map((i) => full.get(i)).filter(Boolean).map((q) => ({ id: q.id, no: q.source_no, stem: q.stem, options: LETTERS.map((k) => q[`opt_${k.toLowerCase()}`]) })) });
}));
// 作答後才回傳該題正確答案
practice.post('/practice/:code/check', wrap(async (req, res) => {
  const e = await open(req);
  const { id, choice } = req.body;
  if (!LETTERS.includes(choice) || !Number.isInteger(id)) fail(400, '答案格式不正確');
  const q = (await get(`SELECT answer FROM questions WHERE ${READY} AND id=?`, e.id, id)) || fail(404, '題目不存在，請重新選題');
  res.json({ correct: q.answer === choice, answer: q.answer });
}));
