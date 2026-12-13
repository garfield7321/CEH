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

test('隨機選題與指定範圍隨機選題', async () => {
  const { id } = await T.ok('POST', '/exams', { title: '抽題', question_count: 5 });
  for (let i = 0; i < 30; i++) await T.ok('POST', `/exams/${id}/questions`, Q(i + 1, 'A', { reviewed: i < 10 }));
  const { run } = await import('../server/db.js');
  const list = async () => (await T.ok('GET', `/exams/${id}`)).questions;
  for (const [i, q] of (await list()).entries()) await run('UPDATE questions SET source_no=?, issues=? WHERE id=?', i + 1, i === 20 ? '[{"level":"error","msg":"x"}]' : '[]', q.id);
  const nos = async () => (await list()).filter((q) => q.selected).sort((a, b) => a.position - b.position).map((q) => q.source_no);
  const draw = (b) => T.req('POST', `/exams/${id}/draw`, b);
  const seen = new Set();
  for (let i = 0; i < 12; i++) { assert.equal((await draw({ mode: 'random' })).data.pool, 29); const n = await nos(); assert.equal(n.length, 5); assert.deepEqual(n, [...n].sort((a, b) => a - b)); n.forEach((x) => seen.add(x)); }
  assert.ok(seen.size > 10, '每次抽題應不同'); assert.ok(!seen.has(21), '需修正的題目不可抽到');
  assert.equal((await draw({ mode: 'range', ranges: '３－５， 12 ~ 13、28' })).data.pool, 6);
  assert.ok((await nos()).every((n) => [3, 4, 5, 12, 13, 28].includes(n)));
  assert.equal((await draw({ mode: 'random', reviewed_only: true })).data.pool, 10);
  const before = await nos();
  for (const b of [{ mode: 'range', ranges: '1-3' }, { mode: 'range', ranges: '' }, { mode: 'range', ranges: 'abc' }, { mode: 'range', ranges: '9-2' }, { mode: 'x' }]) assert.equal((await draw(b)).status, 400, JSON.stringify(b));
  assert.deepEqual(await nos(), before, '失敗時保留原選題');
  const other = new Client(); await other.ok('POST', '/auth/register', { username: 'drawer2', name: '李', password: 'password-2' });
  assert.equal((await other.req('POST', `/exams/${id}/draw`, { mode: 'random' })).status, 404);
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
