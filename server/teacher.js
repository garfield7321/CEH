// 教師端 API：帳號、試卷、PDF 匯入、題目校對、發布與成績。每個端點都只能存取自己的試卷
import crypto from 'node:crypto';
import express from 'express';
import multer from 'multer';
import QRCode from 'qrcode';
import { all, get, run, batch, now, putBlob, getBlob } from './db.js';
import { sha, hashPassword, checkPassword, cookies, openSession, currentTeacher, tooMany, clearHits } from './auth.js';
import { startImport, applyKey } from './import.js';
import { submitAttempt } from './student.js';
import { parseAnswerKey } from './parser.js';
import { LETTERS, fail, str, wrap, selectedQuestions } from './util.js';

export const teacher = express.Router();
export const MAX_PDF = 40 * 1024 * 1024;

/* ───────── 帳號 ───────── */
const same = (a, b) => crypto.timingSafeEqual(Buffer.from(sha(a), 'hex'), Buffer.from(sha(b), 'hex'));
teacher.post('/auth/register', wrap(async (req, res) => {
  const { username = '', name = '', password = '', signupCode = '' } = req.body;
  if (tooMany(`reg:${req.ip}`, 20, 36e5)) fail(429, '嘗試次數過多，請稍後再試');
  const need = process.env.TEACHER_SIGNUP_CODE;
  if (need && !same(String(signupCode), need)) fail(403, '教師註冊碼不正確');
  if (!/^[\w.@-]{3,60}$/.test(username)) fail(400, '帳號須為 3–60 個英數字（可用 . _ @ -）');
  if (!str(name, 40, '姓名').trim()) fail(400, '請輸入姓名');
  if (str(password, 200, '密碼').length < 8) fail(400, '密碼至少 8 個字元');
  const r = await run('INSERT OR IGNORE INTO teachers(username,name,pass_hash,created_at) VALUES(?,?,?,?)', username, name.trim(), await hashPassword(password), now());
  if (!r.rowsAffected) fail(409, '此帳號已被使用');
  await openSession(req, res, Number(r.lastInsertRowid));
  res.json({ ok: true });
}));
teacher.post('/auth/login', wrap(async (req, res) => {
  const { username = '', password = '' } = req.body;
  const key = `login:${req.ip}:${String(username).toLowerCase()}`;
  if (tooMany(key, 10, 15 * 6e4)) fail(429, '登入失敗次數過多，請 15 分鐘後再試');
  const t = await get('SELECT * FROM teachers WHERE lower(username)=lower(?)', String(username));
  if (!t || !(await checkPassword(String(password), t.pass_hash))) fail(401, '帳號或密碼不正確');
  clearHits(key);
  await openSession(req, res, t.id);
  res.json({ ok: true });
}));
teacher.post('/auth/logout', wrap(async (req, res) => {
  await run('DELETE FROM sessions WHERE token_hash=?', sha(cookies(req).teacher || ''));
  res.clearCookie('teacher', { path: '/' }).json({ ok: true });
}));

teacher.use(wrap(async (req, res, next) => {
  req.teacher = await currentTeacher(req);
  if (!req.teacher) fail(401, '請先登入');
  next();
}));
teacher.get('/auth/me', (req, res) => res.json(req.teacher));

/* ───────── 試卷 ───────── */
const ownExam = async (req, id = req.params.id) => (await get('SELECT * FROM exams WHERE id=? AND teacher_id=?', Number(id) || 0, req.teacher.id)) || fail(404, '找不到試卷');
const draftExam = async (req, id) => { const e = await ownExam(req, id); if (e.status !== 'draft') fail(409, '試卷已發布，題目與設定已鎖定'); return e; };
const count = (v) => { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > 500) fail(400, '題數須為正整數（1–500）'); return n; };
const title = (v) => str(v ?? '', 100, '試卷名稱').trim() || fail(400, '請輸入試卷名稱');
const outQ = (q) => ({ ...q, issues: JSON.parse(q.issues), reviewed: !!q.reviewed, selected: !!q.selected });

export function publishProblems(exam, qs) {
  const sel = qs.filter((q) => q.selected).sort((a, b) => a.position - b.position || a.id - b.id);
  const out = [];
  const each = exam.pick_mode !== 'manual';
  const diff = exam.question_count - sel.length;
  if (each && diff > 0) out.push({ msg: `抽題範圍只有 ${sel.length} 題，不足每人 ${exam.question_count} 題` });
  else if (!each && diff) out.push({ msg: `已選 ${sel.length} 題，與設定的 ${exam.question_count} 題不符，${diff > 0 ? `還差 ${diff} 題` : `多了 ${-diff} 題`}` });
  sel.forEach((q, i) => {
    const miss = LETTERS.filter((k) => !q[`opt_${k.toLowerCase()}`].trim());
    const why = [!q.stem.trim() && '題幹空白', miss.length && `缺少選項 ${miss.join('、')}`, !q.answer && '未設定正確答案', !q.reviewed && '待校對'].filter(Boolean);
    if (why.length) out.push({ id: q.id, msg: `${each ? (q.source_no ? `原題號 ${q.source_no}` : '自建題') : `第 ${i + 1} 題`}：${why.join('、')}` });
  });
  if (!each && exam.score_mode === 'custom' && sel.length) {
    const sum = Math.round(sel.reduce((s, q) => s + q.points, 0) * 100) / 100;
    if (sum !== 100) out.push({ msg: `自訂配分合計須為 100 分，目前為 ${sum} 分` });
    if (sel.some((q) => !(q.points > 0))) out.push({ msg: '每題配分須大於 0' });
  }
  return out;
}

teacher.get('/exams', wrap(async (req, res) => res.json(await all(`SELECT e.*,
  (SELECT COUNT(*) FROM questions q WHERE q.exam_id=e.id AND q.selected=1) selected_count,
  (SELECT COUNT(*) FROM attempts a WHERE a.exam_id=e.id AND a.submitted_at IS NOT NULL) submitted_count,
  (SELECT COUNT(*) FROM attempts a WHERE a.exam_id=e.id) attempt_count
  FROM exams e WHERE teacher_id=? ORDER BY id DESC`, req.teacher.id))));
teacher.post('/exams', wrap(async (req, res) => {
  const r = await run('INSERT INTO exams(teacher_id,title,question_count,created_at) VALUES(?,?,?,?)', req.teacher.id, title(req.body.title), count(req.body.question_count), now());
  res.json({ id: Number(r.lastInsertRowid) });
}));
teacher.get('/exams/:id', wrap(async (req, res) => {
  const exam = await ownExam(req);
  const qs = await all('SELECT * FROM questions WHERE exam_id=? ORDER BY pdf_id IS NULL, pdf_id, id', exam.id);
  const pdfs = await all('SELECT id,filename,pages,status,progress,message FROM pdfs WHERE exam_id=? ORDER BY id', exam.id);
  const { n } = await get('SELECT COUNT(*) n FROM attempts WHERE exam_id=?', exam.id);
  res.json({ exam: { ...exam, attempts: n }, questions: qs.map(outQ), pdfs, problems: exam.status === 'draft' ? publishProblems(exam, qs) : [] });
}));
teacher.patch('/exams/:id', wrap(async (req, res) => {
  const exam = await ownExam(req);
  const b = req.body; const set = {};
  if ('title' in b) set.title = title(b.title);
  if ('question_count' in b || 'score_mode' in b) {
    if (exam.status !== 'draft') fail(409, '試卷已發布，題數與配分已鎖定');
    if ('question_count' in b) set.question_count = count(b.question_count);
    if (b.score_mode === 'custom' && exam.pick_mode !== 'manual') fail(409, '每位學生題目不同時，各題須等權計分');
    if ('score_mode' in b) set.score_mode = ['equal', 'custom'].includes(b.score_mode) ? b.score_mode : fail(400, '配分方式不正確');
  }
  if ('show_score' in b) set.show_score = b.show_score ? 1 : 0;
  if ('answer_release' in b) {
    if (!['never', 'now', 'at'].includes(b.answer_release)) fail(400, '答案公布方式不正確');
    set.answer_release = b.answer_release; set.answer_release_at = null;
    if (b.answer_release === 'at') {
      const d = new Date(b.answer_release_at);
      if (!b.answer_release_at || Number.isNaN(+d)) fail(400, '請設定答案公布時間');
      set.answer_release_at = d.toISOString();
    }
  }
  const keys = Object.keys(set);
  if (keys.length) await run(`UPDATE exams SET ${keys.map((k) => `${k}=?`).join(',')} WHERE id=?`, ...Object.values(set), exam.id);
  res.json({ ok: true });
}));
teacher.delete('/exams/:id', wrap(async (req, res) => {
  const { id } = await ownExam(req);
  await batch([
    ['DELETE FROM blobs WHERE id IN (SELECT blob_id FROM pdfs WHERE exam_id=? UNION SELECT id FROM images WHERE exam_id=?)', id, id],
    ['DELETE FROM answers WHERE attempt_id IN (SELECT id FROM attempts WHERE exam_id=?)', id],
    ...['attempts', 'images', 'pdfs', 'questions'].map((t) => [`DELETE FROM ${t} WHERE exam_id=?`, id]),
    ['DELETE FROM exams WHERE id=?', id]]);
  res.json({ ok: true });
}));

/* ───────── PDF 與圖片 ───────── */
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_PDF, files: 1 } });
teacher.post('/exams/:id/pdfs', upload.single('file'), wrap(async (req, res) => {
  const exam = await draftExam(req);
  const f = req.file;
  if (!f || !f.buffer.subarray(0, 1024).includes('%PDF-')) fail(400, '請上傳 PDF 檔案');
  const from = req.body.from ? Number(req.body.from) : 1; const to = req.body.to ? Number(req.body.to) : undefined;
  if (!Number.isInteger(from) || from < 1 || (to !== undefined && (!Number.isInteger(to) || to < from))) fail(400, '頁碼範圍不正確');
  const answersFor = req.body.answersFor ? Number(req.body.answersFor) : null;
  if (answersFor && !(await get('SELECT 1 x FROM pdfs WHERE id=? AND exam_id=?', answersFor, exam.id))) fail(400, '找不到要套用答案的題本');
  const name = Buffer.from(f.originalname, 'latin1').toString('utf8').slice(0, 200);
  const r = await run('INSERT INTO pdfs(exam_id,filename,blob_id,created_at) VALUES(?,?,?,?)', exam.id, name, await putBlob(f.buffer), now());
  const id = Number(r.lastInsertRowid);
  startImport(id, { from, to, answersFor });
  res.json({ id });
}));
const ownPdf = async (req) => {
  const p = (await get('SELECT * FROM pdfs WHERE id=?', Number(req.params.id) || 0)) || fail(404, '找不到檔案');
  await ownExam(req, p.exam_id);
  return p;
};
teacher.get('/pdfs/:id/file', wrap(async (req, res) => {
  const p = await ownPdf(req);
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(p.filename)}` }).send(await getBlob(p.blob_id));
}));
// 檔案已存在資料庫，匯入失敗時不必重新上傳
teacher.post('/pdfs/:id/retry', wrap(async (req, res) => {
  const p = await ownPdf(req);
  await draftExam(req, p.exam_id);
  const r = await run(`UPDATE pdfs SET status='processing', progress=0, message='' WHERE id=? AND status='error'`, p.id);
  if (!r.rowsAffected) fail(409, '這份 PDF 不需要重新匯入');
  await run('DELETE FROM questions WHERE pdf_id=?', p.id); // 清掉中斷前只存了一部分的題目
  startImport(p.id, { from: 1 });
  res.json({ ok: true });
}));
teacher.delete('/pdfs/:id', wrap(async (req, res) => {
  const p = await ownPdf(req);
  await draftExam(req, p.exam_id);
  await batch([['DELETE FROM questions WHERE pdf_id=?', p.id], ['DELETE FROM blobs WHERE id=?', p.blob_id], ['DELETE FROM pdfs WHERE id=?', p.id]]);
  res.json({ ok: true });
}));
teacher.post('/exams/:id/answer-key', wrap(async (req, res) => {
  const exam = await draftExam(req);
  const key = parseAnswerKey(str(req.body.text ?? '', 20000, '答案'));
  if (!Object.keys(key).length) fail(400, '看不懂答案格式，請使用「1.A 2.B」「1-5 ABCDA」或連續字母');
  res.json({ found: Object.keys(key).length, applied: await applyKey(exam.id, Number(req.body.pdf_id) || 0, key) });
}));
teacher.post('/exams/:id/images', express.raw({ type: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'], limit: '8mb' }), wrap(async (req, res) => {
  const exam = await draftExam(req);
  const b = req.body;
  if (!Buffer.isBuffer(b) || !b.length) fail(400, '請使用 PNG、JPG、WebP 或 GIF 圖片');
  const hex = b.subarray(0, 4).toString('hex');
  const mime = { '89504e47': 'image/png', 47494638: 'image/gif', 52494646: 'image/webp' }[hex] || (hex.startsWith('ffd8ff') ? 'image/jpeg' : fail(400, '圖片格式不正確'));
  const id = await putBlob(b);
  await run('INSERT INTO images(id,exam_id,mime) VALUES(?,?,?)', id, exam.id, mime);
  res.json({ id });
}));

/* ───────── 題目 ───────── */
const FIELDS = { stem: 20000, opt_a: 5000, opt_b: 5000, opt_c: 5000, opt_d: 5000 };
function questionPatch(b, q) {
  const set = {};
  for (const [k, max] of Object.entries(FIELDS)) if (k in b) set[k] = str(b[k], max, '題目內容').replace(/\r\n/g, '\n');
  if ('answer' in b) {
    set.answer = b.answer === null ? null : LETTERS.includes(b.answer) ? b.answer : fail(400, '正確答案須為 A、B、C 或 D');
    if (set.answer !== q.answer) set.answer_source = 'teacher';
  }
  if ('points' in b) { const p = Number(b.points); if (!(p >= 0 && p <= 100)) fail(400, '配分須介於 0 到 100'); set.points = Math.round(p * 100) / 100; }
  const m = { ...q, ...set };
  const complete = m.stem.trim() && LETTERS.every((k) => m[`opt_${k.toLowerCase()}`].trim()) && m.answer;
  if ('reviewed' in b) {
    if (b.reviewed && !complete) fail(400, '題幹、四個選項與正確答案都完整後，才能標為已校對');
    set.reviewed = b.reviewed ? 1 : 0;
  } else if (q.reviewed && [...Object.keys(FIELDS), 'answer'].some((k) => k in set && set[k] !== q[k])) set.reviewed = 0; // 內容有變就需再次確認
  return set;
}
teacher.post('/exams/:id/questions', wrap(async (req, res) => {
  const exam = await draftExam(req);
  const set = questionPatch(req.body, { stem: '', opt_a: '', opt_b: '', opt_c: '', opt_d: '', answer: null, reviewed: 0 });
  const cols = ['exam_id', ...Object.keys(set)];
  const r = await run(`INSERT INTO questions(${cols.join(',')}) VALUES(${cols.map(() => '?').join(',')})`, exam.id, ...Object.values(set));
  res.json({ id: Number(r.lastInsertRowid) });
}));
const ownQuestion = async (req) => {
  const q = (await get('SELECT * FROM questions WHERE id=?', Number(req.params.id) || 0)) || fail(404, '找不到題目');
  await draftExam(req, q.exam_id);
  return q;
};
teacher.patch('/questions/:id', wrap(async (req, res) => {
  const q = await ownQuestion(req);
  const set = questionPatch(req.body, q); const keys = Object.keys(set);
  if (keys.length) await run(`UPDATE questions SET ${keys.map((k) => `${k}=?`).join(',')} WHERE id=?`, ...Object.values(set), q.id);
  res.json(outQ(await get('SELECT * FROM questions WHERE id=?', q.id)));
}));
teacher.delete('/questions/:id', wrap(async (req, res) => {
  const q = await ownQuestion(req);
  await run('DELETE FROM questions WHERE id=?', q.id);
  res.json({ ok: true });
}));
// 題庫可能有數百題，合併成少數幾句 SQL（編號皆為已驗證的整數）
function saveSelection(examId, ids, ...more) {
  const stmts = [['UPDATE questions SET selected=0, position=0 WHERE exam_id=?', examId]];
  for (let i = 0; i < ids.length; i += 400) {
    const part = ids.slice(i, i + 400).map(Number);
    stmts.push([`UPDATE questions SET selected=1, position=CASE id ${part.map((id, k) => `WHEN ${id} THEN ${i + k + 1}`).join(' ')} END WHERE exam_id=? AND id IN (${part.join(',')})`, examId]);
  }
  return batch([...stmts, ...more]);
}
// 以完整的入選清單（依出題順序）取代目前選題
teacher.put('/exams/:id/selection', wrap(async (req, res) => {
  const exam = await draftExam(req);
  const { ids } = req.body;
  if (!Array.isArray(ids) || new Set(ids).size !== ids.length) fail(400, '選題清單格式不正確');
  const own = new Set((await all('SELECT id FROM questions WHERE exam_id=?', exam.id)).map((q) => q.id));
  if (ids.some((i) => !own.has(i))) fail(400, '選題清單含有不存在的題目，請重新整理');
  await saveSelection(exam.id, ids);
  res.json({ ok: true });
}));
// 選題模式。隨機與指定範圍：把符合條件的題目設為抽題範圍，學生開始作答時各自抽題。內容不完整，或需修正且尚未校對的題目不會被抽到
export function parseRanges(text) {
  const out = [];
  for (const part of str(text ?? '', 500, '題號範圍').normalize('NFKC').replace(/\s*[-~–—至到]\s*/g, '-').split(/[\s,、;]+/).filter(Boolean)) {
    const m = part.match(/^(\d{1,5})(?:-(\d{1,5}))?$/) || fail(400, `看不懂「${part}」，請輸入題號範圍，例如 1-100, 250-300`);
    const a = Number(m[1]); const b = Number(m[2] ?? m[1]);
    if (a > b) fail(400, `範圍「${part}」的起始題號大於結束題號`);
    out.push([a, b]);
  }
  return out.length ? out : fail(400, '請輸入題號範圍，例如 1-100');
}
teacher.post('/exams/:id/pick', wrap(async (req, res) => {
  const exam = await draftExam(req);
  const { mode, ranges, pdf_id: pdf, reviewed_only: only } = req.body;
  if (!['manual', 'random', 'range'].includes(mode)) fail(400, '選題模式不正確');
  const set = [`UPDATE exams SET pick_mode=?, score_mode=CASE WHEN ?='manual' THEN score_mode ELSE 'equal' END WHERE id=? AND status='draft'`, mode, mode, exam.id];
  if (mode === 'manual') { // 改回全班同一份，清空選題由老師重新勾選
    if (exam.pick_mode !== 'manual') await saveSelection(exam.id, [], set);
    return res.json({ pool: 0 });
  }
  const within = mode === 'range' ? parseRanges(ranges) : null;
  const pool = (await all('SELECT * FROM questions WHERE exam_id=? ORDER BY pdf_id IS NULL, pdf_id, id', exam.id)).filter((q) =>
    q.stem.trim() && q.answer && LETTERS.every((k) => q[`opt_${k.toLowerCase()}`].trim())
    && (q.reviewed || (!only && !JSON.parse(q.issues).some((i) => i.level === 'error')))
    && (!within || ((!pdf || q.pdf_id === Number(pdf)) && within.some(([a, b]) => q.source_no >= a && q.source_no <= b))));
  const need = exam.question_count;
  if (pool.length < need) fail(400, `符合條件的題目只有 ${pool.length} 題，不足每人 ${need} 題。請放寬條件或修改題數`);
  await saveSelection(exam.id, pool.map((q) => q.id), set);
  res.json({ pool: pool.length });
}));

/* ───────── 發布與管理 ───────── */
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
teacher.post('/exams/:id/publish', wrap(async (req, res) => {
  const exam = await draftExam(req);
  if (await get(`SELECT 1 x FROM pdfs WHERE exam_id=? AND status='processing'`, exam.id)) fail(409, 'PDF 仍在處理中，請稍候再發布');
  const problems = publishProblems(exam, await all('SELECT * FROM questions WHERE exam_id=?', exam.id));
  if (problems.length) fail(422, '試卷尚未符合發布條件', { problems });
  let { code } = exam;
  while (!code) {
    const c = Array.from({ length: 6 }, () => CODE_CHARS[crypto.randomInt(CODE_CHARS.length)]).join('');
    if (!(await get('SELECT 1 x FROM exams WHERE code=?', c))) code = c;
  }
  // 條件併入 SQL，避免檢查後、發布前題目又被改動
  const stmts = [[`UPDATE exams SET status='published', code=?, published_at=? WHERE id=? AND status='draft' 
    AND NOT EXISTS(SELECT 1 FROM questions WHERE exam_id=exams.id AND selected=1 AND (reviewed=0 OR answer IS NULL))
    AND (SELECT COUNT(*) FROM questions WHERE exam_id=exams.id AND selected=1) BETWEEN question_count AND CASE WHEN pick_mode='manual' THEN question_count ELSE 1000000 END`, code, now(), exam.id]];
  if (exam.score_mode === 'equal') stmts.push(['UPDATE questions SET points=? WHERE exam_id=? AND selected=1', 100 / exam.question_count, exam.id]);
  const [r] = await batch(stmts);
  if (!r.rowsAffected) fail(409, '題目剛剛有變動，請重新整理後再發布');
  res.json({ code });
}));
teacher.post('/exams/:id/unpublish', wrap(async (req, res) => {
  const exam = await ownExam(req);
  const r = await run(`UPDATE exams SET status='draft' WHERE id=? AND status!='draft' AND NOT EXISTS(SELECT 1 FROM attempts WHERE exam_id=exams.id)`, exam.id);
  if (!r.rowsAffected) fail(409, '已有學生作答，不能退回編輯');
  res.json({ ok: true });
}));
teacher.post('/exams/:id/close', wrap(async (req, res) => {
  const exam = await ownExam(req);
  if (exam.status !== 'published') fail(409, '測驗不在進行中');
  await run(`UPDATE exams SET status='closed' WHERE id=?`, exam.id);
  const open = await all('SELECT id FROM attempts WHERE exam_id=? AND submitted_at IS NULL', exam.id);
  for (const a of open) await submitAttempt(exam.id, a.id);
  res.json({ collected: open.length });
}));
teacher.post('/exams/:id/reopen', wrap(async (req, res) => {
  const exam = await ownExam(req);
  if (exam.status !== 'closed') fail(409, '測驗尚未結束');
  await run(`UPDATE exams SET status='published' WHERE id=?`, exam.id);
  res.json({ ok: true });
}));
teacher.get('/exams/:id/qr.svg', wrap(async (req, res) => {
  const exam = await ownExam(req);
  if (!exam.code) fail(404, '尚未發布');
  const base = /^https?:\/\/[\w.:[\]-]+$/.test(req.query.base || '') ? req.query.base : `${req.protocol}://${req.headers.host}`;
  res.type('image/svg+xml').send(await QRCode.toString(`${base}/t/${exam.code}`, { type: 'svg', margin: 1 }));
}));

/* ───────── 成績 ───────── */
async function results(exam) {
  const each = exam.pick_mode !== 'manual';
  let qs = await selectedQuestions(exam.id);
  const ats = await all('SELECT id,question_ids,class_name,seat_no,name,started_at,submitted_at,correct_count,score,allow_resume FROM attempts WHERE exam_id=?', exam.id);
  const by = {};
  for (const a of await all('SELECT * FROM answers WHERE attempt_id IN (SELECT id FROM attempts WHERE exam_id=?)', exam.id)) (by[a.attempt_id] ??= {})[a.question_id] = a;
  const cmp = (a, b) => a.localeCompare(b, 'zh-Hant', { numeric: true });
  ats.sort((a, b) => cmp(a.class_name, b.class_name) || cmp(a.seat_no, b.seat_no));
  const own = ats.map((a) => (a.question_ids ? JSON.parse(a.question_ids) : null));
  if (each) { const used = new Set(own.flat()); qs = qs.filter((q) => used.has(q.id)); } // 只回傳有學生抽到的題目
  return {
    each, count: exam.question_count,
    questions: qs.map((q, i) => ({ id: q.id, no: each ? null : i + 1, source_no: q.source_no, answer: q.answer, points: q.points, stem: each ? q.stem.slice(0, 80) : q.stem })),
    attempts: ats.map(({ question_ids, ...a }, n) => ({
      ...a, allow_resume: !!a.allow_resume,
      answers: (own[n] || qs.map((q) => q.id)).map((qid) => { const x = by[a.id]?.[qid]; return { qid, choice: x?.choice ?? null, confirmed: !!x?.confirmed, correct: !!x?.is_correct, earned: x?.earned ?? 0 }; }),
    })),
  };
}
teacher.get('/exams/:id/results', wrap(async (req, res) => res.json(await results(await ownExam(req)))));

const tw = (iso) => (iso ? new Date(iso).toLocaleString('sv-SE', { timeZone: 'Asia/Taipei' }) : '');
const round2 = (n) => Math.round(n * 100) / 100;
const cell = (v) => {
  let s = String(v ?? '');
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`; // 防止 Excel 把學生輸入當成公式
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
teacher.get('/exams/:id/results.csv', wrap(async (req, res) => {
  const exam = await ownExam(req);
  const { each, questions: qs, attempts } = await results(exam);
  const m = new Map(qs.map((q) => [q.id, q]));
  const said = (x) => (x.choice ? (x.confirmed ? x.choice : `${x.choice}（未確認）`) : '未作答');
  const rows = each ? [
    ['班級', '座號', '姓名', '狀態', '總分', '滿分', '答對題數', '開始時間', '繳交時間', ...Array.from({ length: exam.question_count }, (_, i) => ['原題號', '作答', '正確答案', '得分'].map((t) => `第${i + 1}題${t}`)).flat()],
    ...attempts.map((a) => [a.class_name, a.seat_no, a.name, a.submitted_at ? '已繳交' : '作答中', a.score ?? '', 100, a.correct_count ?? '', tw(a.started_at), tw(a.submitted_at),
      ...a.answers.flatMap((x) => [m.get(x.qid)?.source_no ?? '自建題', said(x), m.get(x.qid)?.answer ?? '', a.submitted_at ? round2(x.earned) : ''])]),
  ] : [
    ['班級', '座號', '姓名', '狀態', '總分', '滿分', '答對題數', '開始時間', '繳交時間', ...qs.flatMap((q) => [`第${q.no}題作答`, `第${q.no}題得分`])],
    ['', '', '（正確答案／配分）', '', '', '', '', '', '', ...qs.flatMap((q) => [q.answer, round2(q.points)])],
    ...attempts.map((a) => [a.class_name, a.seat_no, a.name, a.submitted_at ? '已繳交' : '作答中', a.score ?? '', 100, a.correct_count ?? '', tw(a.started_at), tw(a.submitted_at),
      ...a.answers.flatMap((x) => [said(x), a.submitted_at ? round2(x.earned) : ''])]),
  ];
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="results.csv"; filename*=UTF-8''${encodeURIComponent(`${exam.title}_成績.csv`)}` })
    .send(`﻿${rows.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`);
}));
const ownAttempt = async (req) => {
  const a = (await get('SELECT * FROM attempts WHERE id=?', req.params.id)) || fail(404, '找不到作答紀錄');
  await ownExam(req, a.exam_id);
  return a;
};
teacher.post('/attempts/:id/allow-resume', wrap(async (req, res) => {
  const a = await ownAttempt(req);
  if (a.submitted_at) fail(409, '已繳交的作答不能再開啟');
  await run('UPDATE attempts SET allow_resume=1 WHERE id=?', a.id);
  res.json({ ok: true });
}));
teacher.delete('/attempts/:id', wrap(async (req, res) => {
  const a = await ownAttempt(req);
  await batch([['DELETE FROM answers WHERE attempt_id=?', a.id], ['DELETE FROM attempts WHERE id=?', a.id]]);
  res.json({ ok: true });
}));
