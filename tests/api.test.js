import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'quiz-api-'));
delete process.env.TURSO_DATABASE_URL; delete process.env.DATABASE_URL;
// 設定 TEST_DATABASE_URL（空白的 PostgreSQL）可改在 PostgreSQL 上跑同一組測試
if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
 delete process.env.TEACHER_SIGNUP_CODE;
const { initDb } = await import('../server/db.js');
const { app } = await import('../server/app.js');
let server; let base;
before(async () => { await initDb(); server = app.listen(0); await new Promise((r) => server.once('listening', r)); base = `http://127.0.0.1:${server.address().port}/api`; });
after(() => server.close());

class Client {
  jar = {};
  async req(method, url, body, headers = {}) {
    const form = body instanceof FormData;
    const res = await fetch(base + url, { method, body: body === undefined ? undefined : form || Buffer.isBuffer(body) ? body : JSON.stringify(body),
      headers: { 'X-Requested-With': 'quiz', ...(body !== undefined && !form && !Buffer.isBuffer(body) ? { 'Content-Type': 'application/json' } : {}), cookie: Object.entries(this.jar).map(([k, v]) => `${k}=${v}`).join('; '), ...headers } });
    for (const c of res.headers.getSetCookie()) { const [k, v] = c.split(';')[0].split('='); if (v) this.jar[k] = v; else delete this.jar[k]; }
    const buf = Buffer.from(await res.arrayBuffer()); let data = null; try { data = JSON.parse(buf); } catch { /* 非 JSON */ }
    return { status: res.status, data, buf, headers: res.headers };
  }
  async ok(...a) { const r = await this.req(...a); assert.equal(r.status, 200, `${a[0]} ${a[1]} → ${r.status} ${r.buf.toString().slice(0, 300)}`); return r.data; }
}
const T = new Client();
const Q = (n, answer = 'A', extra = {}) => ({ stem: `題目 ${n}`, opt_a: '甲', opt_b: '乙', opt_c: '丙', opt_d: '丁', answer, reviewed: true, ...extra });
async function publish(title, answers, settings = {}, points) {
  const { id } = await T.ok('POST', '/exams', { title, question_count: answers.length });
  const ids = [];
  for (const [i, a] of answers.entries()) ids.push((await T.ok('POST', `/exams/${id}/questions`, Q(i + 1, a, points ? { points: points[i] } : {}))).id);
  await T.ok('PUT', `/exams/${id}/selection`, { ids });
  await T.ok('PATCH', `/exams/${id}`, { ...settings, ...(points ? { score_mode: 'custom' } : {}) });
  const { code } = await T.ok('POST', `/exams/${id}/publish`, {});
  return { id, code, ids };
}
const start = async (code, className, seatNo, name) => { const c = new Client(); const s = await c.ok('POST', `/take/${code}/start`, { className, seatNo, name }); return { c, s }; };

test('教師註冊、登入與存取權限', async () => {
  assert.equal((await T.req('GET', '/exams')).status, 401);
  assert.equal((await T.req('POST', '/auth/register', { username: 't1', name: '王', password: 'x' })).status, 400);
  await T.ok('POST', '/auth/register', { username: 'teacher1', name: '王老師', password: 'password-1' });
  assert.equal((await T.ok('GET', '/auth/me')).name, '王老師');
  assert.equal((await new Client().req('POST', '/auth/login', { username: 'teacher1', password: 'wrong' })).status, 401);
  assert.equal((await T.req('POST', '/exams', { title: 'x', question_count: 1 }, { 'X-Requested-With': '' })).status, 403, '缺少自訂標頭須擋下（CSRF）');
});

test('題數須為正整數', async () => {
  for (const n of [0, -1, 1.5, 'abc', null]) assert.equal((await T.req('POST', '/exams', { title: 'x', question_count: n })).status, 400, String(n));
});

test('25 題 PDF → 選 20 題 → 發布；條件不符時阻擋', async () => {
  const { id } = await T.ok('POST', '/exams', { title: '第一次小考', question_count: 20 });
  const fd = new FormData(); fd.append('file', new Blob([fs.readFileSync(new URL('./fixtures/quiz-25.pdf', import.meta.url))], { type: 'application/pdf' }), '題本二十五.pdf');
  const { id: pdf } = await T.ok('POST', `/exams/${id}/pdfs`, fd);
  let d; for (let i = 0; i < 100; i++) { d = await T.ok('GET', `/exams/${id}`); if (d.pdfs[0].status !== 'processing') break; await new Promise((r) => setTimeout(r, 200)); }
  assert.equal(d.pdfs[0].status, 'done', d.pdfs[0].message); assert.equal(d.pdfs[0].filename, '題本二十五.pdf'); assert.equal(d.questions.length, 25);
  assert.ok(d.questions.every((q) => !q.reviewed), '匯入後一律待校對');

  const pick = d.questions.slice(0, 19).map((q) => q.id);
  await T.ok('PUT', `/exams/${id}/selection`, { ids: pick });
  let r = await T.req('POST', `/exams/${id}/publish`, {});
  assert.equal(r.status, 422); assert.match(r.data.problems[0].msg, /已選 19 題.*20 題不符.*還差 1 題/);
  assert.ok(r.data.problems.some((p) => /待校對/.test(p.msg)));

  const q23 = d.questions[22];
  assert.equal((await T.req('PATCH', `/questions/${q23.id}`, { reviewed: true })).status, 400, '缺選項不可標為已校對');
  await T.ok('PATCH', `/questions/${q23.id}`, { opt_c: '區塊鏈', reviewed: true });
  const all = [q23.id, ...pick];
  for (const q of pick) await T.ok('PATCH', `/questions/${q}`, { reviewed: true });
  await T.ok('PUT', `/exams/${id}/selection`, { ids: [...all, d.questions[23].id] });
  r = await T.req('POST', `/exams/${id}/publish`, {}); assert.match(r.data.problems[0].msg, /已選 21 題.*多了 1 題/);
  await T.ok('PUT', `/exams/${id}/selection`, { ids: all });
  const { code } = await T.ok('POST', `/exams/${id}/publish`, {});

  assert.equal((await T.req('PATCH', `/questions/${q23.id}`, { answer: 'B' })).status, 409, '發布後題目鎖定');
  assert.equal((await T.req('PATCH', `/exams/${id}`, { question_count: 3 })).status, 409);
  const { c, s } = await start(code, '201', '5', '陳同學');
  assert.equal(s.questions.length, 20); assert.deepEqual(s.questions.map((q) => q.no), Array.from({ length: 20 }, (_, i) => i + 1));
  assert.match(s.questions[0].stem, /監督式學習/, '依出題順序重新編號');
  const raw = JSON.stringify(s); for (const k of ['answer"', 'source_page', 'issues', 'note', 'points']) assert.ok(!raw.includes(`"${k}`), `學生端不得出現 ${k}`);
  for (const u of [`/pdfs/${pdf}/file`, `/exams/${id}`, `/exams/${id}/results`, `/exams/${id}/results.csv`]) assert.equal((await c.req('GET', u)).status, 401, u);
  // 圖片：入選題目的圖，學生可讀
  const img = raw.match(/img:(\w{32})/)[1]; assert.equal((await c.req('GET', `/images/${img}`)).headers.get('content-type'), 'image/png');
  // 其他教師無法存取
  const T2 = new Client(); await T2.ok('POST', '/auth/register', { username: 'teacher2', name: '李', password: 'password-2' });
  for (const u of [`/pdfs/${pdf}/file`, `/exams/${id}`, `/exams/${id}/results`]) assert.equal((await T2.req('GET', u)).status, 404, u);
});

test('匯入中斷後可重新匯入，不必重傳', async () => {
  const { id } = await T.ok('POST', '/exams', { title: '重新匯入', question_count: 1 });
  const fd = new FormData(); fd.append('file', new Blob([fs.readFileSync(new URL('./fixtures/two-column.pdf', import.meta.url))], { type: 'application/pdf' }), 'x.pdf');
  const { id: pdf } = await T.ok('POST', `/exams/${id}/pdfs`, fd);
  const wait = async () => { for (let i = 0; i < 100; i++) { const d = await T.ok('GET', `/exams/${id}`); if (d.pdfs[0].status !== 'processing') return d; await new Promise((r) => setTimeout(r, 200)); } };
  assert.equal((await wait()).questions.length, 18);
  assert.equal((await T.req('POST', `/pdfs/${pdf}/retry`, {})).status, 409);
  const { run } = await import('../server/db.js'); await run("UPDATE pdfs SET status='error' WHERE id=?", pdf);
  await T.ok('POST', `/pdfs/${pdf}/retry`, {});
  const d = await wait(); assert.equal(d.pdfs[0].status, 'done'); assert.equal(d.questions.length, 18, '不可重複匯入');
});

test('隨機與指定範圍：每位學生各自抽題、作答、計分與統計', async () => {
  const { id } = await T.ok('POST', '/exams', { title: '抽題', question_count: 5 });
  for (let i = 0; i < 30; i++) await T.ok('POST', `/exams/${id}/questions`, Q(i + 1, 'ABCD'[i % 4], { reviewed: i < 20 }));
  const { run } = await import('../server/db.js');
  const list = async () => (await T.ok('GET', `/exams/${id}`)).questions;
  for (const [i, q] of (await list()).entries()) await run('UPDATE questions SET source_no=?, issues=? WHERE id=?', i + 1, i === 20 ? '[{"level":"error","msg":"x"}]' : '[]', q.id);
  const nos = async () => (await list()).filter((q) => q.selected).sort((a, b) => a.position - b.position).map((q) => q.source_no);
  const pick = (b) => T.req('POST', `/exams/${id}/pick`, b);
  assert.equal((await pick({ mode: 'random' })).data.pool, 29, '需修正的題目不列入'); assert.ok(!(await nos()).includes(21));
  assert.equal((await pick({ mode: 'range', ranges: '３－５， 12 ~ 13、28' })).data.pool, 6); assert.deepEqual(await nos(), [3, 4, 5, 12, 13, 28]);
  for (const b of [{ mode: 'range', ranges: '1-3' }, { mode: 'range', ranges: '' }, { mode: 'range', ranges: 'abc' }, { mode: 'range', ranges: '9-2' }, { mode: 'x' }]) assert.equal((await pick(b)).status, 400, JSON.stringify(b));
  assert.deepEqual(await nos(), [3, 4, 5, 12, 13, 28], '失敗時保留原範圍');
  const bad = await T.req('POST', `/exams/${id}/publish`, {}); assert.equal(bad.status, 422); assert.match(bad.data.problems[0].msg, /原題號 28：待校對/);
  assert.equal((await T.req('PATCH', `/exams/${id}`, { score_mode: 'custom' })).status, 409);
  const other = new Client(); await other.ok('POST', '/auth/register', { username: 'drawer2', name: '李', password: 'password-2' });
  assert.equal((await other.req('POST', `/exams/${id}/pick`, { mode: 'random' })).status, 404);
  await pick({ mode: 'manual' }); assert.deepEqual(await nos(), []); assert.equal((await T.ok('GET', `/exams/${id}`)).exam.pick_mode, 'manual');
  assert.equal((await pick({ mode: 'random', reviewed_only: true })).data.pool, 20);
  // 範圍縮到不足時不可發布
  const all20 = (await list()).filter((q) => q.selected).map((q) => q.id);
  await T.ok('PUT', `/exams/${id}/selection`, { ids: all20.slice(0, 4) }); assert.equal((await T.req('POST', `/exams/${id}/publish`, {})).status, 422);
  await T.ok('PUT', `/exams/${id}/selection`, { ids: all20 });
  await T.ok('PATCH', `/exams/${id}`, { answer_release: 'now' });
  const { code } = await T.ok('POST', `/exams/${id}/publish`, {});
  const key = new Map((await list()).map((q) => [q.id, q.answer]));

  const st = await Promise.all(Array.from({ length: 8 }, (_, i) => start(code, '301', String(i + 1), `生${i + 1}`)));
  const sets = st.map(({ s }) => s.questions.map((q) => q.id));
  for (const x of sets) { assert.equal(x.length, 5); assert.equal(new Set(x).size, 5); assert.ok(x.every((q) => all20.includes(q))); }
  assert.ok(new Set(sets.map((x) => x.join())).size >= 7, '每位學生的題目應不同');
  assert.deepEqual((await st[0].c.ok('GET', `/take/${code}`)).questions.map((q) => q.id), sets[0], '重新整理後題目與順序不變');
  const foreign = all20.find((q) => !sets[0].includes(q));
  assert.equal((await st[0].c.req('PUT', `/take/${code}/answers/${foreign}`, { choice: 'A', confirmed: true })).status, 404, '不能作答別人的題目');
  for (const q of sets[0].slice(0, 4)) await st[0].c.ok('PUT', `/take/${code}/answers/${q}`, { choice: key.get(q), confirmed: true });
  const done = await st[0].c.ok('POST', `/take/${code}/submit`, {});
  assert.equal(done.result.score, 80); assert.equal(done.result.correct, 4); assert.deepEqual(done.result.questions.map((q) => q.id), sets[0]);
  // 換裝置後題目不變
  const R0 = await T.ok('GET', `/exams/${id}/results`); await T.ok('POST', `/attempts/${R0.attempts[1].id}/allow-resume`, {});
  assert.deepEqual((await start(code, '301', '2', '生2')).s.questions.map((q) => q.id), sets[1]);
  assert.equal((await T.ok('POST', `/exams/${id}/close`, {})).collected, 7);
  const R = await T.ok('GET', `/exams/${id}/results`);
  assert.equal(R.each, true); assert.equal(R.questions.length, new Set(sets.flat()).size);
  R.attempts.forEach((a, i) => { assert.deepEqual(a.answers.map((x) => x.qid), sets[i]); assert.equal(a.score, i ? 0 : 80); });
  const csv = (await T.req('GET', `/exams/${id}/results.csv`)).buf.toString().trim().split('\r\n').map((l) => l.split(','));
  assert.equal(csv.length, 9); assert.ok(csv.every((l) => l.length === 9 + 5 * 4)); assert.equal(csv[1][9], String((await list()).find((q) => q.id === sets[0][0]).source_no)); assert.equal(csv[1][12], '20');
});

test('練習模式：學生自主選題、即時核對、測驗進行中暫停', async () => {
  const { id } = await T.ok('POST', '/exams', { title: '練習卷', question_count: 2 });
  const ids = []; for (let i = 0; i < 12; i++) ids.push((await T.ok('POST', `/exams/${id}/questions`, Q(i + 1, 'ABCD'[i % 4], { reviewed: i < 10 }))).id);
  const { run } = await import('../server/db.js'); for (const [i, q] of ids.entries()) await run('UPDATE questions SET source_no=? WHERE id=?', i + 1, q);
  const exam = async () => (await T.ok('GET', `/exams/${id}`)).exam;
  assert.equal((await T.req('GET', `/exams/${id}/qr.svg?kind=practice`)).status, 404);
  assert.equal((await T.req('PATCH', `/exams/${id}`, { practice: 'x' })).status, 400);
  await T.ok('PATCH', `/exams/${id}`, { practice: 'auto' }); const { practice_code: code } = await exam(); assert.match(code, /^[A-Z0-9]{6}$/);
  const c = new Client(); const P = `/practice/${code}`;
  assert.deepEqual(await c.ok('GET', P), { title: '練習卷', total: 10, from: 1, to: 10, max: 200 });
  assert.equal((await c.ok('GET', `${P}/list`)).length, 10, '未校對的題目不列入');
  const ask = (b) => c.req('POST', `${P}/questions`, b);
  const r = await ask({ ranges: '2-4, 11', order: 'asc' }); assert.deepEqual(r.data.questions.map((q) => q.no), [2, 3, 4]);
  for (const x of [r, await c.req('GET', `${P}/list`)]) assert.ok(!/answer|note|reviewed/.test(x.buf.toString()), '不可外洩答案');
  const seen = new Set(); for (let i = 0; i < 8; i++) { const q = (await ask({ count: 4, order: 'random' })).data.questions.map((x) => x.id); assert.equal(new Set(q).size, 4); seen.add(q.join()); } assert.ok(seen.size > 4);
  assert.deepEqual((await ask({ ids: [ids[5], ids[1], ids[11], 999999] })).data.questions.map((q) => q.id), [ids[5], ids[1]]);
  for (const b of [{ ranges: '50-60' }, { ranges: 'x' }, { count: 0 }, { count: 1.5 }, { ids: 'a' }, { ids: [] }]) assert.equal((await ask(b)).status, 400, JSON.stringify(b));
  assert.deepEqual(await c.ok('POST', `${P}/check`, { id: ids[1], choice: 'B' }), { correct: true, answer: 'B' });
  assert.deepEqual(await c.ok('POST', `${P}/check`, { id: ids[2], choice: 'B' }), { correct: false, answer: 'C' });
  assert.equal((await c.req('POST', `${P}/check`, { id: ids[11], choice: 'B' })).status, 404); assert.equal((await c.req('POST', `${P}/check`, { id: ids[1], choice: 'Z' })).status, 400);
  // 測驗進行中：auto 暫停、always 可用；結束後恢復
  await T.ok('PUT', `/exams/${id}/selection`, { ids: ids.slice(0, 2) }); await T.ok('POST', `/exams/${id}/publish`, {});
  for (const x of [await c.req('GET', P), await c.req('GET', `${P}/list`), await ask({}), await c.req('POST', `${P}/check`, { id: ids[1], choice: 'B' })]) assert.equal(x.status, 403);
  await T.ok('PATCH', `/exams/${id}`, { practice: 'always' }); await c.ok('GET', P); await T.ok('PATCH', `/exams/${id}`, { practice: 'auto' });
  await T.ok('POST', `/exams/${id}/close`, {}); await c.ok('GET', P); assert.equal((await exam()).practice_code, code, '代碼不變');
  assert.equal((await T.ok('GET', `/exams/${id}/results`)).attempts.length, 0, '練習不產生成績');
  await T.ok('PATCH', `/exams/${id}`, { practice: 'off' }); assert.equal((await c.req('GET', P)).status, 404);
});

test('舊資料庫啟動時自動補上新欄位，既有試卷維持全班同一份', async () => {
  const { run, get } = await import('../server/db.js');
  const { code } = await publish('舊試卷', ['A', 'B']); const { c, s } = await start(code, '1', '1', '甲');
  await run('ALTER TABLE exams DROP COLUMN pick_mode'); await run('ALTER TABLE attempts DROP COLUMN question_ids'); await run('ALTER TABLE exams DROP COLUMN practice'); await run('ALTER TABLE exams DROP COLUMN practice_code');
  await initDb(); await initDb();
  assert.equal((await get('SELECT pick_mode FROM exams WHERE code=?', code)).pick_mode, 'manual');
  assert.deepEqual((await c.ok('GET', `/take/${code}`)).questions.map((q) => q.id), s.questions.map((q) => q.id));
  await c.ok('PUT', `/take/${code}/answers/${s.questions[0].id}`, { choice: 'A', confirmed: true });
  assert.equal((await c.ok('POST', `/take/${code}/submit`, {})).result.score, 50);
});

test('作答、未確認、改答、恢復、計分、重複繳交與 CSV', async () => {
  const { id, code } = await publish('計分測驗', ['A', 'B', 'C', 'D']);
  const { c, s } = await start(code, ' ２０１ ', '05', '=林同學');
  const [q1, q2, q3] = s.questions.map((q) => q.id); const put = (q, choice, confirmed) => c.ok('PUT', `/take/${code}/answers/${q}`, { choice, confirmed });
  await put(q1, 'A', true); await put(q2, 'B', true); await put(q2, 'C', false); await put(q3, 'A', true); await c.ok('PUT', `/take/${code}/position`, { index: 2 });
  const back = await c.ok('GET', `/take/${code}`);
  assert.equal(back.current, 2); assert.deepEqual(back.answers[q1], { choice: 'A', confirmed: true }); assert.deepEqual(back.answers[q2], { choice: 'C', confirmed: false });
  await put(q3, 'C', true);
  assert.equal((await c.req('PUT', `/take/${code}/answers/${q1}`, { choice: 'E', confirmed: true })).status, 400);
  assert.equal((await c.req('PUT', `/take/${code}/answers/999999`, { choice: 'A', confirmed: true })).status, 404);
  const subs = await Promise.all(Array.from({ length: 6 }, () => c.ok('POST', `/take/${code}/submit`, {})));
  for (const x of subs) assert.deepEqual([x.result.score, x.result.correct, x.result.submittedAt], [50, 2, subs[0].result.submittedAt]);
  assert.ok(!('questions' in subs[0].result), '未公布前不得含答案');
  const late = await c.req('PUT', `/take/${code}/answers/${q2}`, { choice: 'B', confirmed: true }); assert.equal(late.status, 409); assert.equal(late.data.submitted, true);
  const R = await T.ok('GET', `/exams/${id}/results`); assert.equal(R.attempts.length, 1); assert.deepEqual([R.attempts[0].class_name, R.attempts[0].seat_no, R.attempts[0].score], ['201', '5', 50]);
  assert.equal((await new Client().req('POST', `/take/${code}/start`, { className: '201', seatNo: '5', name: '別人' })).status, 409, '同座號不可重複作答');
  const csv = await T.req('GET', `/exams/${id}/results.csv`);
  assert.deepEqual([...csv.buf.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'UTF-8 BOM');
  const text = csv.buf.toString('utf8'); assert.match(text, /班級,座號,姓名/); assert.match(text, /201,5,'=林同學,已繳交,50,100,2,/); assert.match(text, /C（未確認）,0,C,25,未作答,0/);
});

test('成績與答案公布設定', async () => {
  const { id, code } = await publish('公布測驗', ['A'], { show_score: false });
  const { c, s } = await start(code, '1', '1', '甲'); const other = await start(code, '1', '2', '乙');
  await c.ok('PUT', `/take/${code}/answers/${s.questions[0].id}`, { choice: 'A', confirmed: true });
  const r = (await c.ok('POST', `/take/${code}/submit`, {})).result; assert.ok(!('score' in r) && !('correct' in r) && !('questions' in r));
  await T.ok('PATCH', `/exams/${id}`, { show_score: true, answer_release: 'at', answer_release_at: new Date(Date.now() + 6e4).toISOString() });
  let g = (await c.ok('GET', `/take/${code}`)).result; assert.equal(g.score, 100); assert.ok(g.answersAt && !('questions' in g));
  await T.ok('PATCH', `/exams/${id}`, { answer_release: 'at', answer_release_at: new Date(Date.now() - 1000).toISOString() });
  g = (await c.ok('GET', `/take/${code}`)).result; assert.equal(g.questions[0].answer, 'A');
  assert.ok(!JSON.stringify(await other.c.ok('GET', `/take/${code}`)).includes('"answer"'), '公布後，未繳交者仍看不到答案');
});

test('自訂配分、等權除不盡仍為滿分', async () => {
  const bad = await T.ok('POST', '/exams', { title: 'x', question_count: 1 }); const b = await T.ok('POST', `/exams/${bad.id}/questions`, Q(1, 'A', { points: 90 }));
  await T.ok('PUT', `/exams/${bad.id}/selection`, { ids: [b.id] }); await T.ok('PATCH', `/exams/${bad.id}`, { score_mode: 'custom' });
  assert.match((await T.req('POST', `/exams/${bad.id}/publish`, {})).data.problems[0].msg, /合計須為 100 分，目前為 90/);
  const run = async (ex, picks) => { const { c, s } = await start(ex.code, '1', '1', '甲'); for (const [i, p] of picks.entries()) await c.ok('PUT', `/take/${ex.code}/answers/${s.questions[i].id}`, { choice: p, confirmed: true }); return (await c.ok('POST', `/take/${ex.code}/submit`, {})).result.score; };
  assert.equal(await run(await publish('配分', ['A', 'B'], {}, [70, 30]), ['A', 'C']), 70);
  assert.equal(await run(await publish('三題', ['A', 'B', 'C']), ['A', 'B', 'C']), 100);
  assert.equal(await run(await publish('三題', ['A', 'B', 'C']), ['A', 'B', 'D']), 66.67);
});

test('換裝置、收卷、退回編輯', async () => {
  const { id, code } = await publish('管理', ['A']);
  const { c, s } = await start(code, '3', '7', '丙'); await c.ok('PUT', `/take/${code}/answers/${s.questions[0].id}`, { choice: 'A', confirmed: true });
  const phone = new Client(); const who = { className: '3', seatNo: '7', name: '丙' };
  assert.equal((await phone.req('POST', `/take/${code}/start`, who)).status, 409);
  const at = (await T.ok('GET', `/exams/${id}/results`)).attempts[0]; await T.ok('POST', `/attempts/${at.id}/allow-resume`, {});
  assert.equal((await phone.ok('POST', `/take/${code}/start`, who)).answers[s.questions[0].id].confirmed, true);
  assert.equal((await c.ok('GET', `/take/${code}`)).state, 'new', '舊裝置失效');
  assert.equal((await T.req('POST', `/exams/${id}/unpublish`, {})).status, 409);
  assert.equal((await T.ok('POST', `/exams/${id}/close`, {})).collected, 1);
  assert.equal((await phone.ok('GET', `/take/${code}`)).result.score, 100);
  assert.equal((await new Client().req('POST', `/take/${code}/start`, { className: '3', seatNo: '8', name: '丁' })).status, 403);
});

test('全班 45 人同時作答與繳交', async () => {
  const { id, code } = await publish('同時', ['A', 'B', 'C', 'D', 'A']);
  await Promise.all(Array.from({ length: 45 }, async (_, i) => { const { c, s } = await start(code, '301', String(i + 1), `學生${i + 1}`); await Promise.all(s.questions.map((q, k) => c.ok('PUT', `/take/${code}/answers/${q.id}`, { choice: 'ABCDA'[k], confirmed: k < i % 6 }))); await c.ok('POST', `/take/${code}/submit`, {}); }));
  const { attempts } = await T.ok('GET', `/exams/${id}/results`); assert.equal(attempts.length, 45);
  for (const a of attempts) assert.equal(a.score, ((+a.seat_no - 1) % 6) * 20);
});
