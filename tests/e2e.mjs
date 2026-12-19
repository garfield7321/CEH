// 瀏覽器驗收：啟動真實伺服器，以介面操作完成整個流程。畫面存於 test-output/
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from './browser.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'test-output'); fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out);
const PORT = 3987; const URL_ = `http://localhost:${PORT}`;
const server = spawn(process.execPath, ['server/index.js'], { cwd: root, stdio: 'inherit', env: { ...process.env, PORT, DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'quiz-e2e-')), TEACHER_SIGNUP_CODE: 'SCHOOL', TURSO_DATABASE_URL: '', DATABASE_URL: process.env.TEST_DATABASE_URL || '' } });
for (let i = 0; i < 50; i++) { try { await fetch(`${URL_}/healthz`); break; } catch { await new Promise((r) => setTimeout(r, 200)); } }

const browser = await launch();
const errors = []; let n = 0;
const pass = (t) => console.log(`✔ ${++n}. ${t}`);
async function open(opts) { const ctx = await browser.newContext({ locale: 'zh-TW', ...opts }); const p = await ctx.newPage(); p.setDefaultTimeout(15000); p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => { if (m.type() === 'error' && !/status of 4\d\d/.test(m.text())) errors.push(m.text()); }); return p; }
const shot = (p, name, full) => p.screenshot({ path: path.join(out, `${name}.png`), fullPage: !!full });
const noOverflow = async (p, where) => assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${where} 不應出現水平捲動`);
const phone = { viewport: { width: 375, height: 740 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };

try {
  /* ── 教師 ── */
  const t = await open({ viewport: { width: 1440, height: 900 } });
  await t.goto(`${URL_}/teacher`); await t.getByText('第一次使用，建立帳號').click();
  await t.locator('#name').waitFor(); await t.fill('#username', 'demo.teacher'); await t.fill('#name', '測試'); await t.fill('#password', 'demo-pass-123'); await t.fill('#signupCode', 'SCHOOL'); await t.getByRole('button', { name: '建立帳號' }).click();
  await t.getByRole('button', { name: '建立第一份試卷' }).click(); await t.fill('#nt', '資訊科技 第一次小考'); await t.fill('#nc', '20'); await t.locator('dialog').getByRole('button', { name: '建立試卷' }).click();
  await t.setInputFiles('#file', path.join(root, 'tests/fixtures/quiz-25.pdf')); await t.getByRole('button', { name: '上傳並擷取題目' }).click();
  await t.getByText(/擷取 25 題，其中 25 題附答案，1 題內容需修正/).waitFor(); await shot(t, '01-匯入');
  pass('上傳 25 題 PDF，擷取 25 題與答案頁，並偵測到 1 題缺選項');

  await t.getByRole('link', { name: '校對題目' }).click(); await t.locator('.stage canvas').waitFor(); assert.equal(await t.locator('.qrow').count(), 25);
  // 三種選題模式
  const picked = () => t.locator('.qrow').evaluateAll((r) => r.map((x) => Number(x.querySelector('b').textContent.match(/\d+/)[0])));
  await t.getByRole('button', { name: '隨機選題', exact: true }).click(); await t.getByRole('button', { name: '套用隨機選題' }).click();
  await t.getByText('已設定：每位學生從 24 題中隨機抽 20 題').waitFor(); assert.ok(!(await picked()).includes(23), '缺選項的題目不可列入');
  await t.getByRole('button', { name: '指定範圍隨機' }).click(); await t.getByRole('button', { name: '套用指定範圍隨機' }).click(); await t.getByText('請輸入題號範圍，例如 1-100').waitFor();
  const apply = async () => { await t.getByRole('button', { name: '套用指定範圍隨機' }).click(); await t.locator('dialog').getByRole('button', { name: '套用' }).click(); };
  await t.fill('#rg', '1-10'); await apply(); await t.getByText(/符合條件的題目只有 10 題，不足每人 20 題/).waitFor();
  await t.fill('#rg', '2-22'); await apply(); await t.getByText('已設定：每位學生從 21 題中隨機抽 20 題').waitFor(); await t.getByText('從 21 題中每人隨機 20 題').waitFor();
  const nos = await picked(); assert.equal(nos.length, 21); assert.ok(nos.every((x) => x >= 2 && x <= 22)); await t.waitForTimeout(600); await shot(t, '02-指定範圍隨機');
  await t.setViewportSize({ width: 390, height: 800 }); await noOverflow(t, '選題模式（手機）'); await shot(t, '02-選題模式手機'); await t.setViewportSize({ width: 1440, height: 900 });
  await t.getByRole('link', { name: '排序與配分' }).click(); await t.getByText('每位學生的題目與順序都不同').waitFor(); await t.getByRole('link', { name: '更改選題模式' }).click();
  await t.getByRole('button', { name: '老師選題', exact: true }).click(); await t.getByRole('button', { name: '改用老師選題' }).click(); await t.locator('dialog').getByRole('button', { name: '套用' }).click(); await t.getByText('已選 0／20 題').waitFor();
  await t.getByRole('button', { name: /^全部/ }).click();
  const boxes = t.locator('.qrow input[type=checkbox]');
  pass('隨機選題、指定範圍隨機選題與老師選題可切換');
  for (let i = 0; i < 19; i++) await boxes.nth(i).check();
  await t.getByText('已選 19／20 題').waitFor();
  await t.getByRole('link', { name: '設定與發布' }).click(); await t.getByRole('button', { name: '發布試卷' }).click();
  await t.getByText(/已選 19 題，與設定的 20 題不符，還差 1 題/).first().waitFor(); await shot(t, '02-阻止發布', true);
  pass('題數不符（19／20）時提示並阻止發布');

  await t.getByRole('link', { name: '校對與選題' }).click();
  await t.locator('.qopen').nth(22).click(); await t.getByText('缺少選項 C').waitFor();
  await t.getByRole('button', { name: '確認校對，下一題' }).click(); await t.getByText(/都完整後，才能標為已校對/).waitFor();
  pass('缺少選項的題目無法標為已校對');
  await t.locator('[name=opt_c]').fill('區塊鏈');
  await t.waitForTimeout(800); await shot(t, '03-校對');
  await t.getByRole('button', { name: '確認校對，下一題' }).click(); await t.locator('.qrow').nth(22).getByText('已校對').waitFor();
  await boxes.nth(22).check(); await t.getByText('已選 20／20 題').waitFor();

  // 在原始 PDF 框選擷取圖片，插入題目
  await t.locator('.qopen').nth(6).click(); await t.waitForTimeout(800); await t.locator('[name=stem]').focus();
  const before = (await t.locator('[name=stem]').inputValue()).match(/img:/g).length;
  await t.getByRole('button', { name: '框選擷取圖片' }).click(); const b = await t.locator('.stagewrap').boundingBox();
  await t.mouse.move(b.x + 60, b.y + 80); await t.mouse.down(); await t.mouse.move(b.x + 260, b.y + 200, { steps: 5 }); await t.mouse.up();
  await t.getByText('已將擷取的圖片插入題目').waitFor(); assert.equal((await t.locator('[name=stem]').inputValue()).match(/img:/g).length, before + 1);
  await t.locator('[name=stem]').evaluate((e) => { const l = e.value.split('\n').filter((x) => x); e.value = l.filter((x, i) => !x.includes('img:') || l.findIndex((y) => y.includes('img:')) === i).join('\n'); e.dispatchEvent(new Event('input', { bubbles: true })); });
  pass('可在原始 PDF 上框選擷取圖片並插入題目');

  // 逐題確認
  await t.getByRole('button', { name: /^已選待校對/ }).click();
  for (let i = 19; i > 0; i--) { await t.locator('.qrow').first().locator('.qopen').click(); const id = await t.locator('.qrow').first().getAttribute('data-id'); await t.locator(`.qrow[data-id="${id}"].on`).waitFor(); await t.getByRole('button', { name: '確認校對，下一題' }).click(); await t.locator(`.qrow[data-id="${id}"] .tag.ok`).waitFor(); await t.getByRole('button', { name: /^已選待校對/ }).click(); await t.getByRole('button', { name: `已選待校對 ${i - 1}`, exact: true }).waitFor(); }
  await t.getByRole('link', { name: '排序與配分' }).click(); await t.locator('.order li').nth(19).waitFor(); await t.getByText('每題 5 分，滿分 100 分').waitFor();
  await t.getByRole('button', { name: '第 4 題上移' }).click(); await t.locator('.order li').nth(2).getByText(/Python/).waitFor(); await shot(t, '04-排序');
  pass('逐題校對、勾選 20 題並調整順序');
  await t.getByRole('button', { name: '學生視角預覽' }).click(); await t.locator('dialog').getByText('第 1／20 題｜已確認 0 題').waitFor(); await shot(t, '05-預覽'); await t.getByRole('button', { name: '關閉預覽' }).click();
  pass('學生視角預覽');
  await t.getByRole('link', { name: '設定與發布' }).click(); await t.getByText('20 題皆已校對，可以發布').waitFor(); await t.getByRole('button', { name: '發布試卷' }).click();
  const code = (await t.locator('.bigcode').textContent()).trim(); assert.match(code, /^[A-Z0-9]{6}$/); await t.locator('.qr').evaluate((i) => i.complete || new Promise((r) => { i.onload = r; })); await shot(t, '06-發布', true);
  pass('發布後產生作答連結、QR Code 與測驗代碼');

  /* ── 學生（手機） ── */
  const s = await open(phone);
  await s.goto(URL_); await s.fill('#code', code.toLowerCase()); await shot(s, '10-輸入代碼'); await s.getByRole('button', { name: '進入', exact: true }).click();
  await s.fill('#className', '201'); await s.fill('#seatNo', '5'); await s.fill('#name', '陳同學'); await shot(s, '11-填寫資料'); await s.getByRole('button', { name: '開始作答' }).click();
  const prog = (a, c, total = 20) => s.getByText(`第 ${a}／${total} 題｜已確認 ${c} 題`).waitFor();
  const btn = (name) => s.getByRole('button', { name, exact: true }); const pick = (k) => s.locator(`label.opt[data-k=${k}]`).click();
  await prog(1, 0); assert.ok(await btn('確定').isDisabled()); assert.ok(await btn('上一題').isDisabled());
  pass('第一題停用「上一題」；未選選項時「確定」停用');
  await pick('A'); await s.getByText('尚未確認，請按「確定」').waitFor(); await btn('確定').click(); await s.getByText('答案已確認').waitFor(); await prog(1, 1); await shot(s, '12-已確認'); await noOverflow(s, '手機作答頁');
  pass('按「確定」後停留原題並顯示「答案已確認」');
  await btn('下一題').click(); await prog(2, 1); await btn('下一題').click(); await prog(3, 1);
  const pre = await s.locator('.stem pre').innerText(); assert.ok(pre.includes('\n    if i % 2 == 0:\n        total += i\n')); await shot(s, '13-程式碼');
  pass('可跳過題目；程式碼保留縮排與換行');
  await pick('D'); await btn('上一題').click(); await prog(2, 1); await btn('上一題').click(); await prog(1, 1); await s.getByText('答案已確認').waitFor();
  await pick('B'); await s.getByText('尚未確認，請按「確定」').waitFor(); await prog(1, 0); await btn('確定').click(); await prog(1, 1); await pick('A'); await btn('確定').click(); await prog(1, 1);
  pass('回上一題、修改答案後變「尚未確認」，須重新確認');
  await btn('下一題').click(); await btn('下一題').click(); await prog(3, 1); assert.ok(await s.locator('label.opt.on[data-k=D]').isVisible());
  await s.getByText('已自動儲存').waitFor(); await s.reload(); await prog(3, 1); assert.ok(await s.locator('label.opt.on[data-k=D]').isVisible()); await s.getByText('尚未確認，請按「確定」').waitFor(); await btn('上一題').click(); await btn('上一題').click(); await s.getByText('答案已確認').waitFor();
  pass('重新整理後恢復題號、選項與確認狀態');
  // 斷線後恢復
  await s.context().setOffline(true); await btn('下一題').click(); await pick('C'); await btn('確定').click(); await s.getByText('連線中斷，重試中…').waitFor(); await shot(s, '14-斷線'); assert.equal(await s.getByText('答案已確認').count(), 0); await s.context().setOffline(false); await s.getByText('答案已確認').waitFor({ timeout: 20000 }); await prog(2, 2);
  pass('斷線時不會誤報已確認，恢復連線後自動補存');

  // 依序作答到最後一題：第 3 題留「未確認」，第 4 題跳過
  // 出題順序：原第 1,2,4,3,5…19,23 題，正解如下
  const key = 'ACBBCCBCDBBCCBDACDBA';
  await btn('下一題').click(); await btn('下一題').click();
  for (let i = 5; i <= 20; i++) { await btn('下一題').click(); await s.getByText(new RegExp(`第 ${i}／20 題`)).waitFor(); await pick(i === 6 ? 'A' : key[i - 1]); await btn('確定').click(); await s.getByText('答案已確認').waitFor(); if (i === 7) { await s.locator('.stem img').first().evaluate((im) => im.decode()); await shot(s, '15-圖片題'); } if (i === 6) await shot(s, '15-表格題'); }
  await prog(20, 18); assert.equal(await btn('下一題').count(), 0); assert.ok(await btn('繳交').isVisible()); await shot(s, '16-最後一題');
  pass('最後一題以「繳交」取代「下一題」，並保留「確定」「上一題」');
  await btn('繳交').click(); const d = s.locator('dialog'); await d.getByText('只有已確認的答案會計分', { exact: false }).waitFor(); assert.deepEqual(await d.locator('.sum dd').allTextContents(), ['18 題', '1 題', '1 題']); assert.deepEqual(await d.locator('.chip').allTextContents(), ['第 3 題', '第 4 題']); await shot(s, '17-繳交確認');
  await d.getByRole('button', { name: '返回檢查' }).click(); await prog(3, 18);
  pass('繳交前列出未確認與未選答題號，「返回檢查」回到第一道');
  await s.locator('.q-map button').nth(19).click(); await btn('繳交').click(); await s.locator('dialog').getByRole('button', { name: '確認繳交' }).dblclick(); await s.getByText('已完成繳交').waitFor();
  assert.match(await s.locator('.score').textContent(), /^85／100/); await s.getByText('答對 17／20 題').waitFor(); await s.getByText('正確答案尚未公布').waitFor(); await shot(s, '18-成績');
  await s.reload(); await s.getByText('已完成繳交').waitFor();
  pass('有未完成題目仍可確認繳交；17／20 題正確得 85 分，重新整理不重複繳交');

  /* ── 成績 ── */
  await t.getByRole('link', { name: '作答與成績' }).click(); await t.getByText('已繳交 1 人').waitFor(); await shot(t, '20-成績');
  const [dl] = await Promise.all([t.waitForEvent('download'), t.getByRole('link', { name: '匯出 CSV' }).click()]); const csv = fs.readFileSync(await dl.path()); assert.deepEqual([...csv.subarray(0, 3)], [0xef, 0xbb, 0xbf]); assert.match(csv.toString('utf8'), /201,5,陳同學,已繳交,85,100,17,/); fs.copyFileSync(await dl.path(), path.join(out, '成績.csv')); assert.match(dl.suggestedFilename(), /資訊科技 第一次小考_成績\.csv/);
  await t.getByRole('button', { name: '陳同學' }).click(); await t.locator('dialog').getByText('D（未確認）').waitFor(); await t.locator('dialog').getByRole('button', { name: '關閉' }).click();
  pass('教師可查看逐題作答並匯出 UTF-8 BOM 的 CSV');
  await t.getByRole('link', { name: '測驗連結' }).click(); await t.selectOption('#rel', 'now'); await t.getByRole('button', { name: '儲存設定' }).click(); await t.getByText('設定已儲存').waitFor(); await s.reload(); await s.locator('.review').nth(19).waitFor(); await shot(s, '19-公布答案', true);
  pass('教師公布答案後，已繳交學生才看得到正確答案');

  /* ── 單題試卷，手動新增題目 ── */
  await t.getByRole('link', { name: '題本線上作答' }).click(); await t.getByRole('button', { name: '建立試卷' }).click(); await t.fill('#nt', '單題測驗'); await t.fill('#nc', '1'); await t.locator('dialog').getByRole('button', { name: '建立試卷' }).click();
  await t.getByRole('button', { name: '不使用 PDF，手動新增題目' }).click(); await t.locator('[name=stem]').fill('若 \\(x^2=49\\) 且 \\(x>0\\)，則 \\(x\\) 為何？'); for (const [k, v] of Object.entries({ a: '5', b: '6', c: '\\(\\sqrt{49}\\)', d: '8' })) await t.locator(`[name=opt_${k}]`).fill(v);
  await t.locator('.ans').nth(2).click(); await t.getByRole('button', { name: '確認校對，下一題' }).click(); await t.locator('.qrow .tag.ok').waitFor(); await t.locator('.qrow input').check(); await t.getByText('已選 1／1 題').waitFor();
  await t.getByRole('link', { name: '設定與發布' }).click(); await t.getByRole('button', { name: '發布試卷' }).click(); const code2 = (await t.locator('.bigcode').textContent()).trim();
  await s.goto(`${URL_}/t/${code2}`); await s.fill('#className', '201'); await s.fill('#seatNo', '5'); await s.fill('#name', '陳同學'); await btn('開始作答').click(); await prog(1, 0, 1);
  assert.ok(await btn('上一題').isDisabled()); assert.ok(await btn('繳交').isVisible()); assert.ok(await btn('確定').isVisible()); assert.ok(await s.locator('.stem .katex').count()); await pick('C'); await btn('確定').click(); await s.getByText('答案已確認').waitFor(); await shot(s, '21-單題試卷'); await btn('繳交').click(); await s.locator('dialog').getByRole('button', { name: '確認繳交' }).click(); await s.getByText('已完成繳交').waitFor(); assert.match(await s.locator('.score').textContent(), /^100／100/);
  pass('單題試卷直接顯示「確定」「繳交」並停用「上一題」，可正常繳交得 100 分');

  /* ── 每位學生題目不同 ── */
  await t.getByRole('link', { name: '題本線上作答' }).click(); await t.getByRole('button', { name: '建立試卷' }).click(); await t.fill('#nt', '隨機測驗'); await t.fill('#nc', '3'); await t.locator('dialog').getByRole('button', { name: '建立試卷' }).click(); await t.getByRole('button', { name: '不使用 PDF，手動新增題目' }).waitFor();
  await t.evaluate(async () => { const id = location.hash.match(/\d+/)[0]; for (let i = 1; i <= 12; i++) await fetch(`/api/exams/${id}/questions`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'quiz' }, body: JSON.stringify({ stem: `隨機題 ${i}`, opt_a: '甲', opt_b: '乙', opt_c: '丙', opt_d: '丁', answer: 'A', reviewed: true }) }); });
  await t.reload(); await t.getByRole('link', { name: '校對與選題' }).click(); await t.getByRole('button', { name: '隨機選題', exact: true }).click(); await t.getByRole('button', { name: '套用隨機選題' }).click(); await t.getByText('從 12 題中每人隨機 3 題').waitFor();
  await t.getByRole('button', { name: '學生視角預覽' }).click(); await t.locator('dialog').getByText('第 1／3 題｜已確認 0 題').waitFor(); await t.getByRole('button', { name: '關閉預覽' }).click();
  await t.getByRole('link', { name: '設定與發布' }).click(); await t.getByText(/每位學生會隨機抽 3 題，可以發布/).waitFor(); await t.getByRole('button', { name: '發布試卷' }).click(); const code3 = (await t.locator('.bigcode').textContent()).trim();
  const seen = [];
  for (let k = 1; k <= 3; k++) {
    const p = await open(phone); await p.goto(`${URL_}/t/${code3}`); await p.fill('#className', '301'); await p.fill('#seatNo', String(k)); await p.fill('#name', `同學${k}`); await p.getByRole('button', { name: '開始作答' }).click();
    const mine = [];
    for (let i = 1; i <= 3; i++) { await p.getByText(`第 ${i}／3 題｜`).waitFor(); mine.push(await p.locator('.stem').textContent()); await p.getByRole('radio').first().check({ force: true }); await p.getByRole('button', { name: '確定', exact: true }).click(); await p.getByText('答案已確認').waitFor(); if (i < 3) await p.getByRole('button', { name: '下一題' }).click(); }
    await p.reload(); await p.getByText('第 3／3 題｜已確認 3 題').waitFor(); assert.equal(await p.locator('.stem').textContent(), mine[2], '重新整理後題目不變');
    await p.getByRole('button', { name: '繳交', exact: true }).click(); await p.locator('dialog').getByRole('button', { name: '確認繳交' }).click(); await p.getByText('已完成繳交').waitFor(); assert.match(await p.locator('.score').textContent(), /^100／100/);
    assert.equal(new Set(mine).size, 3); seen.push(mine.join('|')); await p.context().close();
  }
  assert.ok(new Set(seen).size > 1, '不同學生的題目應不同');
  await t.getByRole('link', { name: '作答與成績' }).click(); await t.getByText('已繳交 3 人').waitFor(); await shot(t, '22-各自抽題成績'); await t.getByRole('button', { name: '同學1' }).click(); await t.locator('dialog').getByText('原題號').waitFor(); await shot(t, '23-各自抽題明細'); await t.locator('dialog').getByRole('button', { name: '關閉' }).click();
  pass('隨機模式下每位學生題目不同，重新整理不變，計分與成績統計正確');

  /* ── 練習模式 ── */
  await t.getByRole('link', { name: '練習模式' }).click(); await t.getByLabel(/一律開放/).check(); await t.getByRole('button', { name: '儲存設定' }).click(); const codeP = (await t.locator('.bigcode').textContent()).trim(); await t.locator('.qr').evaluate((i) => i.complete || new Promise((r) => { i.onload = r; })); await shot(t, '40-練習設定', true);
  const z = await open(phone); await z.goto(URL_); await z.fill('#code', codeP.toLowerCase()); await z.getByRole('button', { name: '進入', exact: true }).click(); await z.getByText('要練習哪些題目？').waitFor(); assert.ok(z.url().includes('/p/')); await noOverflow(z, '練習選題'); await shot(z, '41-練習選題');
  const zb = (name) => z.getByRole('button', { name, exact: true }); const ans = async (k) => { await z.locator(`.opt[data-k=${k}]`).click(); await zb('確定').click(); };
  await z.getByLabel('自己勾選題目').check(); await z.locator('.pick-row').nth(11).waitFor(); await z.getByPlaceholder('搜尋題號或文字').fill('隨機題 1'); for (const k of [0, 1, 2]) await z.locator('.pick-row input').nth(k).check(); await z.getByText('已勾選 3 題').waitFor(); await noOverflow(z, '練習勾選'); await shot(z, '42-自己勾選');
  await zb('開始練習（3 題）').click(); await z.getByText('第 1／3 題｜答對 0／0').waitFor(); assert.ok(await zb('確定').isDisabled());
  await ans('B'); await z.getByText('答錯了，正確答案是 A').waitFor(); await z.locator('.opt.wrong[data-k=B]').waitFor(); await z.locator('.opt.right[data-k=A]').waitFor(); await shot(z, '43-答錯');
  await zb('下一題').click(); await ans('A'); await z.getByText('答對了').waitFor(); await z.reload(); await z.getByText('第 2／3 題｜答對 1／2').waitFor(); await z.getByText('答對了').waitFor();
  await zb('下一題').click(); await zb('看結果').click(); await z.getByText('未作答的題目').waitFor(); await noOverflow(z, '練習結果'); await shot(z, '44-練習結果', true);
  await z.getByRole('button', { name: '再練一次答錯的 1 題' }).click(); await z.getByText('第 1／1 題｜答對 0／0').waitFor(); await ans('A'); await z.getByText('答對了').waitFor(); await zb('重新選題').click(); await z.getByText('要練習哪些題目？').waitFor(); assert.equal(await z.getByText(/上次答錯的題目/).count(), 0, '答對後移出錯題');
  await z.fill('#n', '5'); await zb('開始練習').click(); await z.getByText('第 1／5 題｜答對 0／0').waitFor();
  await t.getByLabel(/測驗進行中自動暫停/).check(); await t.getByRole('button', { name: '儲存設定' }).click(); await t.getByText('測驗進行中，練習目前暫停').waitFor(); await z.reload(); await z.getByText('測驗進行中，練習暫停').waitFor(); await z.context().close();
  pass('練習模式：自主選題、即時核對、重練錯題、重新整理接續、測驗中暫停');

  /* ── 教師端手機版 ── */
  const m = await open({ ...phone, storageState: await t.context().storageState() }); await m.goto(`${URL_}/teacher`); await m.getByText('我的試卷').first().waitFor(); await shot(m, '30-教師手機'); await noOverflow(m, '教師手機列表'); await m.getByRole('link', { name: /資訊科技/ }).click(); await m.locator('.bigcode').waitFor(); await noOverflow(m, '教師手機測驗頁');
  pass('教師端手機版可用');
  assert.deepEqual(errors.filter((e) => !/ERR_INTERNET_DISCONNECTED|Failed to load resource/.test(e)), [], '瀏覽器不應有錯誤');
  console.log(`\n全部 ${n} 項驗收通過`);
} catch (e) { console.error('✘ 失敗：', e); if (errors.length) console.error(errors); process.exitCode = 1; for (const [i, p] of browser.contexts().flatMap((c) => c.pages()).entries()) await shot(p, `fail-${i}`).catch(() => {}); } finally { await browser.close(); server.kill(); }
