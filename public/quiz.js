// 作答元件：學生端與教師「學生視角預覽」共用，由 adapter 決定資料存到哪裡
import { h, rich, dialog, toast, LETTERS } from './common.js';

/**
 * adapter: { saveAnswer(qid, choice, confirmed), savePosition(index), submit() } 皆回傳 Promise
 * 請求依序送出：同一題的「選取」與「確定」不會互相超車
 */
export function mountQuiz(root, { title, who, questions, answers, current = 0, adapter }) {
  const state = new Map(questions.map((q) => [q.id, { choice: null, confirmed: false, ...answers[q.id] }]));
  let index = current;
  let busy = false;
  let queue = Promise.resolve();
  let unsaved = 0; let failed = false;
  const st = (i = index) => state.get(questions[i].id);
  const last = questions.length - 1;

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  // 斷線時自動重試；伺服器明確拒絕（如已繳交）則交給呼叫端處理
  function enqueue(fn) {
    unsaved++; saveState();
    const p = queue.then(async () => {
      for (let n = 0; ; n++) {
        try { const r = await fn(); failed = false; return r; } catch (e) {
          if (e.status && e.status < 500) throw e;
          failed = true; saveState();
          await wait(Math.min(1000 * 2 ** n, 8000));
        }
      }
    }).finally(() => { unsaved--; saveState(); });
    queue = p.catch((e) => { if (e.data?.submitted) adapter.onLocked?.(); else if (e.status) toast(e.message, true); });
    return p;
  }

  const progress = h('p.q-progress', { 'aria-live': 'polite' });
  const saveEl = h('span.save');
  const stem = h('div.stem.rich');
  const opts = h('div.opts', { role: 'radiogroup', 'aria-label': '選項' });
  const status = h('p.q-status', { role: 'status' });
  const bPrev = h('button.btn.big', { type: 'button', onclick: () => go(index - 1) }, '上一題');
  const bOk = h('button.btn.primary.big', { type: 'button', onclick: confirmAnswer }, '確定');
  const bNext = h('button.btn.big', { type: 'button' });
  bNext.addEventListener('click', () => (index === last ? openSubmit() : go(index + 1)));
  const map = h('div.q-map', { 'aria-label': '題號' });

  root.replaceChildren(h('div.quiz',
    h('header.quiz-head', h('div.quiz-title', h('strong', title), who && h('span', who)), h('div.quiz-line', progress, saveEl), map),
    h('article.quiz-body', stem, opts),
    h('footer.quiz-foot', status, h('div.quiz-btns', bPrev, bOk, bNext))));

  function saveState() {
    saveEl.textContent = failed ? '連線中斷，重試中…' : unsaved ? '儲存中…' : '已自動儲存';
    saveEl.classList.toggle('bad', failed);
  }
  function refresh() {
    const s = st();
    progress.textContent = `第 ${index + 1}／${questions.length} 題｜已確認 ${[...state.values()].filter((x) => x.confirmed).length} 題`;
    for (const el of opts.children) {
      const on = el.dataset.k === s.choice;
      el.classList.toggle('on', on); el.classList.toggle('ok', on && s.confirmed);
      el.querySelector('input').checked = on;
    }
    status.className = `q-status ${s.confirmed ? 'ok' : s.choice ? 'warn' : ''}`;
    status.textContent = s.confirmed ? '答案已確認' : s.choice ? '尚未確認，請按「確定」' : '尚未作答';
    bOk.disabled = busy || !s.choice || s.confirmed;
    bPrev.disabled = index === 0;
    bNext.textContent = index === last ? '繳交' : '下一題';
    bNext.classList.toggle('submit', index === last);
    [...map.children].forEach((b, i) => {
      const x = st(i);
      b.className = x.confirmed ? 'ok' : x.choice ? 'warn' : '';
      b.setAttribute('aria-current', i === index ? 'true' : 'false');
      b.setAttribute('aria-label', `第 ${i + 1} 題，${x.confirmed ? '已確認' : x.choice ? '尚未確認' : '未作答'}`);
    });
  }
  function draw() {
    const q = questions[index];
    stem.innerHTML = rich(q.stem);
    opts.replaceChildren(...q.options.map((t, i) => h('label.opt', { 'data-k': LETTERS[i] },
      h('input', { type: 'radio', name: `q${q.id}`, value: LETTERS[i], onchange: () => choose(LETTERS[i]) }),
      h('span.key', LETTERS[i]), h('div.rich', { html: rich(t) }))));
    refresh();
    map.children[index]?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }
  function choose(k) {
    const s = st(); const q = questions[index];
    if (s.choice === k) return;
    s.choice = k; s.confirmed = false; s.rev = (s.rev || 0) + 1;
    refresh();
    enqueue(() => adapter.saveAnswer(q.id, k, false)).catch(() => {});
  }
  async function confirmAnswer() {
    const s = st(); const q = questions[index]; const { choice, rev } = s;
    if (!choice || busy) return;
    busy = true; bOk.disabled = true; status.textContent = '確認中…';
    try {
      await enqueue(() => adapter.saveAnswer(q.id, choice, true));
      if (s.rev === rev) s.confirmed = true; // 等待期間若又改選，仍須重新確認
    } catch { /* 已由佇列顯示原因 */ }
    busy = false; refresh();
  }
  function go(i) {
    if (i < 0 || i > last || i === index) return;
    index = i; draw(); window.scrollTo(0, 0);
    enqueue(() => adapter.savePosition(i)).catch(() => {});
  }

  async function openSubmit() {
    bNext.disabled = true; await queue; bNext.disabled = false;
    const nos = (f) => questions.map((_, i) => i).filter((i) => f(st(i)));
    const un = nos((s) => s.choice && !s.confirmed); const none = nos((s) => !s.choice);
    const open = [...un, ...none].sort((a, b) => a - b);
    const chips = (list) => h('div.chips', list.map((i) => h('button.chip', { type: 'button', onclick: () => { d.close(); go(i); } }, `第 ${i + 1} 題`)));
    const bGo = h('button.btn.primary.big', { type: 'button' }, '確認繳交');
    const bBack = h('button.btn.big', { type: 'button', onclick: () => { d.close(); if (open.length) go(open[0]); } }, '返回檢查');
    const d = dialog([
      h('h2', '繳交測驗'),
      h('dl.sum', h('div.ok', h('dt', '已確認'), h('dd', `${questions.length - open.length} 題`)), h('div.warn', h('dt', '已選但未確認'), h('dd', `${un.length} 題`)), h('div', h('dt', '未選答'), h('dd', `${none.length} 題`))),
      un.length > 0 && [h('h3', '尚未確認的題目'), chips(un)],
      none.length > 0 && [h('h3', '尚未選答的題目'), chips(none)],
      h('p.note', open.length ? '只有已確認的答案會計分。上列題目若直接繳交，將以 0 分計算。' : '只有已確認的答案會計分。您的答案都已確認。'),
      h('p.note', '繳交後答案會鎖定，無法再修改。'),
      h('div.row.end', bBack, bGo)]);
    bGo.addEventListener('click', async () => {
      bGo.disabled = bBack.disabled = true; bGo.textContent = '繳交中…';
      try { await queue; await adapter.submit(); d.close(); } catch (e) { toast(e.message, true); bGo.disabled = bBack.disabled = false; bGo.textContent = '確認繳交'; }
    });
  }

  map.append(...questions.map((_, i) => h('button', { type: 'button', onclick: () => go(i) }, String(i + 1))));
  draw(); saveState();
}
