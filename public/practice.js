// 練習模式（學生端）。進度與錯題只存在這台裝置的瀏覽器
import { api, h, rich, LETTERS, guard, toast } from './common.js';

const root = document.getElementById('app');
const code = decodeURIComponent(location.pathname.split('/')[2] || '').toUpperCase();
const url = `/practice/${encodeURIComponent(code)}`;
const store = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem(`${k}_${code}`)) ?? d; } catch { return d; } },
  set: (k, v) => { try { if (v === null) localStorage.removeItem(`${k}_${code}`); else localStorage.setItem(`${k}_${code}`, JSON.stringify(v)); } catch { /* 無痕模式可能不允許儲存 */ } },
};
const wrong = new Set(store.get('wrong', []));
let info; let list = null;

async function load() {
  try { info = await api('GET', url); } catch (e) {
    return root.replaceChildren(h('div.gate', h('div.gate-card', h('h1', '無法進入練習'), h('p', e.message), h('div.row', h('button.btn.primary', { onclick: load }, '重試'), h('a.btn', { href: '/' }, '輸入其他代碼')))));
  }
  document.title = `${info.title}｜練習`;
  const s = store.get('session', null);
  if (s?.ids?.length) {
    try {
      const { questions } = await api('POST', `${url}/questions`, { ids: s.ids });
      return run(questions, s.done || {}, s.at || 0);
    } catch (e) { if (e.status) store.set('session', null); }
  }
  setup();
}

/* 選題 */
function setup() {
  if (!info.total) return root.replaceChildren(h('div.result', h('section.panel', h('h1', info.title), h('p', '目前還沒有可以練習的題目，請詢問老師。'))));
  let how = 'all'; const picked = new Set();
  const n = h('input', { id: 'n', type: 'number', min: '1', max: String(info.max), step: '1', inputmode: 'numeric', value: String(Math.min(10, info.total)) });
  const order = h('select', { id: 'order' }, h('option', { value: 'random' }, '隨機順序'), h('option', { value: 'asc' }, '依題號順序'));
  const ranges = h('input', { id: 'ranges', autocomplete: 'off', placeholder: '例如 1-50, 100-120' });
  const search = h('input', { type: 'search', placeholder: '搜尋題號或文字', 'aria-label': '搜尋題目', oninput: () => drawRows() });
  const count = h('strong'); const rows = h('div.pick-list');
  const bGo = h('button.btn.primary.big');
  const kinds = { all: `全部題目（${info.total} 題）`, ...(info.from !== null ? { range: `指定題號範圍（${info.from}–${info.to}）` } : {}), pick: '自己勾選題目', ...(wrong.size ? { wrong: `上次答錯的題目（${wrong.size} 題）` } : {}) };
  const paint = () => { count.textContent = `已勾選 ${picked.size} 題`; bGo.textContent = how === 'pick' ? `開始練習（${picked.size} 題）` : '開始練習'; bGo.disabled = how === 'pick' && !picked.size; };
  const rangeBox = h('div', h('label', { for: 'ranges' }, '題號範圍'), ranges);
  const pickBox = h('div', h('div.row.between.pick-head', count, h('button.link', { type: 'button', onclick: () => { picked.clear(); drawRows(); } }, '全部取消')), search, rows);
  const numBox = h('div', h('label', { for: 'n' }, `題數（最多 ${info.max} 題）`), n);
  function drawRows() {
    const k = search.value.trim().toLowerCase();
    const show = (list || []).filter((q) => !k || String(q.no) === k || q.text.toLowerCase().includes(k));
    rows.replaceChildren(...(show.length ? show.map((q) => h('label.pick-row', h('input', { type: 'checkbox', checked: picked.has(q.id), onchange: (e) => {
      if (!e.target.checked) picked.delete(q.id); else if (picked.size >= info.max) { e.target.checked = false; toast(`一次最多練習 ${info.max} 題`, true); } else picked.add(q.id);
      paint();
    } }), h('span', h('b', q.no ? `第 ${q.no} 題` : '自建題'), ` ${q.text}`))) : [h('p.empty', list ? '沒有符合的題目。' : '載入題目中…')]));
    paint();
  }
  const choose = guard(async (k) => {
    how = k; rangeBox.hidden = k !== 'range'; pickBox.hidden = k !== 'pick'; numBox.hidden = k === 'pick'; paint();
    if (k === 'pick') { drawRows(); if (!list) { list = await api('GET', `${url}/list`); drawRows(); } }
  });
  root.replaceChildren(h('form.result.setup', { novalidate: true, onsubmit: guard(async (e) => {
    e.preventDefault();
    const b = { order: order.value };
    if (how === 'range' && !ranges.value.trim()) { ranges.focus(); return toast('請輸入題號範圍，例如 1-50', true); }
    if (how === 'range') b.ranges = ranges.value;
    if (how === 'pick') b.ids = (list || []).filter((q) => picked.has(q.id)).map((q) => q.id);
    if (how === 'wrong') b.ids = [...wrong];
    if (how !== 'pick') { b.count = Number(n.value); if (!Number.isInteger(b.count) || b.count < 1) { n.focus(); return toast('題數須為正整數', true); } }
    bGo.disabled = true;
    try {
      const r = await api('POST', `${url}/questions`, b);
      if (b.count && r.questions.length < b.count) toast(b.count > info.max ? `一次最多練習 ${info.max} 題` : `符合條件的只有 ${r.questions.length} 題`);
      run(r.questions, {}, 0);
    } finally { bGo.disabled = false; }
  }) }, h('section.panel', h('p.meta', '練習模式，不計入成績'), h('h1', info.title),
    h('fieldset.kinds', h('legend', '要練習哪些題目？'), Object.entries(kinds).map(([k, v]) => h('label.kind', h('input', { type: 'radio', name: 'how', value: k, checked: k === how, onchange: () => choose(k) }), h('span', v)))),
    rangeBox, pickBox, h('div.two', numBox, h('div', h('label', { for: 'order' }, '出題順序'), order)), bGo)));
  choose('all'); window.scrollTo(0, 0);
}

/* 練習 */
function run(questions, done, at) {
  let i = Math.min(at, questions.length - 1); let choice = null; let busy = false;
  const last = questions.length - 1;
  const save = () => store.set('session', { ids: questions.map((q) => q.id), done, at: i });
  const progress = h('p.q-progress', { 'aria-live': 'polite' }); const src = h('span.save');
  const stem = h('div.stem.rich'); const opts = h('div.opts', { role: 'radiogroup', 'aria-label': '選項' }); const status = h('p.q-status', { role: 'status' });
  const bPrev = h('button.btn.big', { type: 'button', onclick: () => go(i - 1) }, '上一題');
  const bOk = h('button.btn.primary.big', { type: 'button', onclick: guard(check) }, '確定');
  const bNext = h('button.btn.big', { type: 'button', onclick: () => (i === last ? finish() : go(i + 1)) });
  const map = h('div.q-map', { 'aria-label': '題號' }, questions.map((_, k) => h('button', { type: 'button', onclick: () => go(k) }, String(k + 1))));

  async function check() {
    const q = questions[i]; const mine = choice;
    if (!mine || done[q.id] || busy) return;
    busy = true; refresh();
    try {
      const r = await api('POST', `${url}/check`, { id: q.id, choice: mine });
      done[q.id] = { choice: mine, ...r };
      if (r.correct) wrong.delete(q.id); else wrong.add(q.id);
      store.set('wrong', [...wrong]); save();
    } finally { busy = false; refresh(); }
  }
  function go(k) { if (k < 0 || k > last || busy) return; i = k; choice = null; save(); draw(); window.scrollTo(0, 0); }
  function refresh() {
    const d = done[questions[i].id]; const all = Object.values(done);
    progress.textContent = `第 ${i + 1}／${questions.length} 題｜答對 ${all.filter((x) => x.correct).length}／${all.length}`;
    for (const el of opts.children) {
      const k = el.dataset.k; const on = (d?.choice ?? choice) === k;
      el.className = `opt${d ? (k === d.answer ? ' right' : on ? ' wrong' : '') : on ? ' on' : ''}`;
      const inp = el.querySelector('input'); inp.checked = on; inp.disabled = !!d || busy;
      el.querySelector('em').textContent = !d ? '' : k === d.answer ? (on ? '答對' : '正確答案') : on ? '你的答案' : '';
    }
    status.className = `q-status ${d ? (d.correct ? 'ok' : 'no') : ''}`;
    status.textContent = busy ? '核對中…' : d ? (d.correct ? '答對了' : `答錯了，正確答案是 ${d.answer}`) : choice ? '按「確定」看答案' : '請選擇答案';
    bOk.disabled = busy || !choice || !!d; bPrev.disabled = i === 0;
    bNext.textContent = i === last ? '看結果' : '下一題';
    bNext.classList.toggle('submit', i === last); bNext.classList.toggle('primary', !!d && i < last);
    [...map.children].forEach((b, k) => {
      const x = done[questions[k].id]; b.className = x ? (x.correct ? 'ok' : 'no') : '';
      b.setAttribute('aria-current', String(k === i)); b.setAttribute('aria-label', `第 ${k + 1} 題，${x ? (x.correct ? '答對' : '答錯') : '未作答'}`);
    });
  }
  function draw() {
    const q = questions[i];
    src.textContent = q.no ? `原題號 ${q.no}` : ''; stem.innerHTML = rich(q.stem);
    opts.replaceChildren(...q.options.map((t, k) => h('label.opt', { 'data-k': LETTERS[k] },
      h('input', { type: 'radio', name: `q${q.id}`, value: LETTERS[k], onchange: () => { choice = LETTERS[k]; refresh(); } }), h('span.key', LETTERS[k]), h('div.rich', { html: rich(t) }), h('em'))));
    refresh(); map.children[i].scrollIntoView({ block: 'nearest', inline: 'center' });
  }
  const leave = () => { store.set('session', null); setup(); };
  function show() {
    root.replaceChildren(h('div.quiz',
      h('header.quiz-head', h('div.quiz-title', h('strong', `${info.title}｜練習`), h('button.link', { type: 'button', onclick: leave }, '重新選題')), h('div.quiz-line', progress, src), map),
      h('article.quiz-body', stem, opts), h('footer.quiz-foot', status, h('div.quiz-btns', bPrev, bOk, bNext))));
    draw(); window.scrollTo(0, 0);
  }
  function finish() {
    const right = questions.filter((q) => done[q.id]?.correct);
    const bad = questions.filter((q) => done[q.id] && !done[q.id].correct);
    const none = questions.filter((q) => !done[q.id]);
    const chips = (qs) => h('div.chips', qs.map((q) => h('button.chip', { type: 'button', onclick: () => { i = questions.indexOf(q); choice = null; save(); show(); } }, `第 ${questions.indexOf(q) + 1} 題`)));
    root.replaceChildren(h('div.result',
      h('section.result-top', h('p.meta', `${info.title}｜練習結果，不計入成績`), h('p.score', String(right.length), h('small', `／${questions.length} 題答對`)),
        h('dl.sum', h('div.ok', h('dt', '答對'), h('dd', `${right.length} 題`)), h('div.no', h('dt', '答錯'), h('dd', `${bad.length} 題`)), h('div', h('dt', '未作答'), h('dd', `${none.length} 題`)))),
      (bad.length > 0 || none.length > 0) && h('section.panel', bad.length > 0 && [h('h3', '答錯的題目'), chips(bad)], none.length > 0 && [h('h3', '未作答的題目'), chips(none)]),
      h('div.stack', bad.length > 0 && h('button.btn.primary.big', { type: 'button', onclick: () => run(bad, {}, 0) }, `再練一次答錯的 ${bad.length} 題`),
        h('button.btn.big', { type: 'button', onclick: () => run(questions, {}, 0) }, '同樣的題目再練一次'), h('button.btn.big', { type: 'button', onclick: leave }, '重新選題'))));
    window.scrollTo(0, 0);
  }
  save(); show();
}
load();
