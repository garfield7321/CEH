// 學生端 API：僅回傳白名單欄位，公布答案前絕不含正確答案、原始頁碼或附註
import crypto from 'node:crypto';
import express from 'express';
import { all, get, run, batch, now, getBlob } from './db.js';
import { sha, newToken, cookies, cookieOpts, currentTeacher, tooMany } from './auth.js';
import { LETTERS, fail, str, wrap, attemptQuestions, sample } from './util.js';
import { norm } from './parser.js';

export const student = express.Router();
const attemptCookie = (examId) => `attempt_${examId}`;
const cleanId = (s) => norm(s).replace(/\s+/g, '').toUpperCase();

async function examByCode(code) {
  return (await get(`SELECT * FROM exams WHERE code=? AND status IN ('published','closed')`, String(code).toUpperCase())) || fail(404, '找不到這份測驗，請確認測驗代碼');
}
async function attemptOf(req, exam) {
  const t = cookies(req)[attemptCookie(exam.id)];
  return t ? get('SELECT * FROM attempts WHERE token_hash=? AND exam_id=?', sha(t), exam.id) : null;
}
const needAttempt = async (req, exam) => (await attemptOf(req, exam)) || fail(401, '請先填寫班級、座號和姓名');
const publicQuestion = (q, i) => ({ id: q.id, no: i + 1, stem: q.stem, options: LETTERS.map((k) => q[`opt_${k.toLowerCase()}`]) });
const answersOpen = (e) => e.answer_release === 'now' || (e.answer_release === 'at' && !!e.answer_release_at && e.answer_release_at <= now());

async function session(exam, at) {
  const who = { className: at.class_name, seatNo: at.seat_no, name: at.name };
  if (at.submitted_at) return { state: 'submitted', who, result: await resultFor(exam, at) };
  const qs = await attemptQuestions(at);
  const ans = await all('SELECT question_id, choice, confirmed FROM answers WHERE attempt_id=?', at.id);
  return {
    state: 'active', who, current: Math.min(at.current_index, qs.length - 1), questions: qs.map(publicQuestion),
    answers: Object.fromEntries(ans.map((a) => [a.question_id, { choice: a.choice, confirmed: !!a.confirmed }])),
  };
}

async function resultFor(exam, at) {
  const out = { submittedAt: at.submitted_at, showScore: !!exam.show_score, showAnswers: answersOpen(exam) };
  if (exam.answer_release === 'at' && !out.showAnswers) out.answersAt = exam.answer_release_at;
  if (out.showScore) Object.assign(out, { score: at.score, total: 100, correct: at.correct_count, count: exam.question_count });
  if (out.showAnswers) {
    const qs = await attemptQuestions(at);
    const ans = Object.fromEntries((await all('SELECT * FROM answers WHERE attempt_id=?', at.id)).map((a) => [a.question_id, a]));
    out.questions = qs.map((q, i) => ({ ...publicQuestion(q, i), answer: q.answer, choice: ans[q.id]?.choice ?? null, confirmed: !!ans[q.id]?.confirmed, correct: !!ans[q.id]?.is_correct }));
  }
  return out;
}

student.get('/take/:code', wrap(async (req, res) => {
  // 全班可能共用同一個對外 IP，上限放寬，只擋暴力猜代碼
  if (tooMany(`code:${req.ip}`, 3000, 6e5)) fail(429, '請求過於頻繁，請稍後再試');
  const exam = await examByCode(req.params.code);
  const at = await attemptOf(req, exam);
  const base = { title: exam.title, count: exam.question_count, code: exam.code, closed: exam.status === 'closed' };
  res.json(at ? { ...base, ...(await session(exam, at)) } : { ...base, state: 'new' });
}));

student.post('/take/:code/start', wrap(async (req, res) => {
  const exam = await examByCode(req.params.code);
  if (exam.status === 'closed') fail(403, '測驗已結束，無法開始作答');
  const cls = cleanId(str(req.body.className ?? '', 20, '班級'));
  const seatNo = cleanId(str(req.body.seatNo ?? '', 10, '座號')).replace(/^0+(?=\d)/, '');
  const name = str(req.body.name ?? '', 30, '姓名').trim();
  if (!cls || !seatNo || !name) fail(400, '請完整填寫班級、座號和姓名');
  const old = await attemptOf(req, exam);
  if (old && !old.submitted_at) {
    if (old.class_name === cls && old.seat_no === seatNo) return res.json(await session(exam, old));
    fail(409, '此裝置有尚未繳交的作答，請重新整理頁面繼續作答');
  }
  const token = newToken();
  const dup = await get('SELECT * FROM attempts WHERE exam_id=? AND class_name=? AND seat_no=?', exam.id, cls, seatNo);
  let id = crypto.randomUUID();
  if (dup) {
    if (dup.submitted_at) fail(409, '此班級座號已經繳交，不能重複作答。若填錯座號請重新輸入，或告知老師');
    if (!dup.allow_resume) fail(409, '此班級座號已在另一個裝置作答。請回到原裝置，或請老師按「允許換裝置」');
    if (dup.name !== name) fail(409, '姓名與原作答紀錄不符，請確認後再試');
    const r = await run('UPDATE attempts SET token_hash=?, allow_resume=0 WHERE id=? AND allow_resume=1', sha(token), dup.id);
    if (!r.rowsAffected) fail(409, '此作答已由其他裝置接續');
    id = dup.id;
  } else {
    const ids = exam.pick_mode === 'manual' ? null
      : JSON.stringify(sample((await all('SELECT id FROM questions WHERE exam_id=? AND selected=1', exam.id)).map((q) => q.id), exam.question_count));
    const r = await run('INSERT OR IGNORE INTO attempts(id,exam_id,token_hash,class_name,seat_no,name,started_at,question_ids) VALUES(?,?,?,?,?,?,?,?)', id, exam.id, sha(token), cls, seatNo, name, now(), ids);
    if (!r.rowsAffected) fail(409, '此班級座號剛剛已開始作答');
  }
  res.cookie(attemptCookie(exam.id), token, cookieOpts(req, 30));
  res.json(await session(exam, await get('SELECT * FROM attempts WHERE id=?', id)));
}));

// 共用電腦：繳交後讓下一位同學使用
student.post('/take/:code/leave', wrap(async (req, res) => {
  const exam = await examByCode(req.params.code);
  const at = await attemptOf(req, exam);
  if (at && !at.submitted_at) fail(409, '尚未繳交，無法換人作答');
  res.clearCookie(attemptCookie(exam.id), { path: '/' }).json({ ok: true });
}));

student.put('/take/:code/answers/:qid', wrap(async (req, res) => {
  const exam = await examByCode(req.params.code);
  const at = await needAttempt(req, exam);
  const { choice, confirmed } = req.body;
  if (!LETTERS.includes(choice) || typeof confirmed !== 'boolean') fail(400, '答案格式不正確');
  if (at.question_ids && !JSON.parse(at.question_ids).includes(Number(req.params.qid))) fail(404, '題目不存在');
  // 「尚未繳交」的條件寫在同一句 SQL，繳交後（含同時送達的請求）一律不再寫入
  const r = await run(`INSERT INTO answers(attempt_id,question_id,choice,confirmed,updated_at)
    SELECT a.id, q.id, ?, ?, ? FROM attempts a JOIN questions q ON q.exam_id=a.exam_id AND q.selected=1
    WHERE a.id=? AND a.submitted_at IS NULL AND q.id=?
    ON CONFLICT(attempt_id,question_id) DO UPDATE SET choice=excluded.choice, confirmed=excluded.confirmed, updated_at=excluded.updated_at`,
  choice, confirmed ? 1 : 0, now(), at.id, Number(req.params.qid) || 0);
  if (!r.rowsAffected) {
    if ((await get('SELECT submitted_at FROM attempts WHERE id=?', at.id))?.submitted_at) fail(409, '測驗已繳交，答案已鎖定', { submitted: true });
    fail(404, '題目不存在');
  }
  res.json({ ok: true, choice, confirmed });
}));

student.put('/take/:code/position', wrap(async (req, res) => {
  const exam = await examByCode(req.params.code);
  const at = await needAttempt(req, exam);
  const i = req.body.index;
  if (!Number.isInteger(i) || i < 0 || i >= exam.question_count) fail(400, '題號不正確');
  await run('UPDATE attempts SET current_index=? WHERE id=? AND submitted_at IS NULL', i, at.id);
  res.json({ ok: true });
}));

// 鎖定、補齊未答、批改、算分在同一個交易內完成；重複執行結果相同，只會有一份成績
export async function submitAttempt(examId, attemptId) {
  const own = (await get('SELECT question_ids FROM attempts WHERE id=?', attemptId))?.question_ids;
  const ids = own ? JSON.parse(own) : [];
  await batch([
    ['UPDATE attempts SET submitted_at=? WHERE id=? AND submitted_at IS NULL', now(), attemptId],
    ['INSERT OR IGNORE INTO answers(attempt_id,question_id,choice,confirmed) SELECT ?, id, NULL, 0 FROM questions WHERE exam_id=? AND selected=1' + (own ? ` AND id IN (${ids.map(() => '?').join(',')})` : ''), attemptId, examId, ...ids],
    ['UPDATE answers SET is_correct = CASE WHEN confirmed=1 AND choice=(SELECT answer FROM questions WHERE id=question_id) THEN 1 ELSE 0 END WHERE attempt_id=?', attemptId],
    ['UPDATE answers SET earned = CASE WHEN is_correct=1 THEN (SELECT points FROM questions WHERE id=question_id) ELSE 0 END WHERE attempt_id=?', attemptId],
    [`UPDATE attempts SET correct_count=(SELECT SUM(is_correct) FROM answers WHERE attempt_id=attempts.id),
      score=(SELECT ROUND(CAST(SUM(earned) AS NUMERIC),2) FROM answers WHERE attempt_id=attempts.id) WHERE id=?`, attemptId],
  ]);
  return get('SELECT * FROM attempts WHERE id=?', attemptId);
}
student.post('/take/:code/submit', wrap(async (req, res) => {
  const exam = await examByCode(req.params.code);
  let at = await needAttempt(req, exam);
  if (!at.submitted_at) at = await submitAttempt(exam.id, at.id);
  res.json(await session(exam, at));
}));

// 圖片：已發布且入選題目的圖才對外，其餘僅限出題教師
student.get('/images/:id', wrap(async (req, res) => {
  const img = /^\w{32}$/.test(req.params.id) && await get('SELECT i.*, e.teacher_id, e.status, e.practice FROM images i JOIN exams e ON e.id=i.exam_id WHERE i.id=?', req.params.id);
  if (!img) fail(404, '找不到圖片');
  const used = img.status !== 'draft' && await get('SELECT 1 FROM questions WHERE exam_id=? AND selected=1 AND (stem||opt_a||opt_b||opt_c||opt_d) LIKE ?', img.exam_id, `%img:${img.id})%`);
  // 練習模式開放時，已校對題目的圖也要能顯示
  const drill = !used && (img.practice === 'always' || (img.practice === 'auto' && img.status !== 'published')) && await get('SELECT 1 FROM questions WHERE exam_id=? AND reviewed=1 AND (stem||opt_a||opt_b||opt_c||opt_d) LIKE ?', img.exam_id, `%img:${img.id})%`);
  if (!used && !drill && (await currentTeacher(req))?.id !== img.teacher_id) fail(404, '找不到圖片');
  res.set({ 'Content-Type': img.mime, 'Cache-Control': 'private, max-age=86400' }).send(await getBlob(img.id));
}));
