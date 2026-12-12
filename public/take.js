import { api, h, rich, LETTERS, fmtTime, toast } from './common.js';
import { mountQuiz } from './quiz.js';

const root = document.getElementById('app');
const code = decodeURIComponent(location.pathname.split('/')[2] || '');
const url = `/take/${encodeURIComponent(code)}`;

async function load() {
  try { show(await api('GET', url)); } catch (e) {
    root.replaceChildren(h('div.gate', h('div.gate-card', h('h1', '無法進入測驗'), h('p', e.message), h('div.row', h('button.btn.primary', { onclick: load }, '重試'), h('a.btn', { href: '/' }, '重新輸入代碼')))));
  }
}
function show(d) {
  document.title = d.title;
  document.body.classList.toggle('center', d.state === 'new');
  if (d.state === 'new') entry(d); else if (d.state === 'active') quiz(d); else result(d);
}

function entry(d) {
  if (d.closed) return root.replaceChildren(h('div.gate', h('div.gate-card', h('h1', d.title), h('p', '測驗已結束，無法開始作答。'))));
  const f = (id, label, attrs) => [h('label', { for: id }, label), h('input', { id, name: id, required: true, autocomplete: 'off', ...attrs })];
  const err = h('p.err', { role: 'alert' });
  const btn = h('button.btn.primary.big', '開始作答');
  root.replaceChildren(h('div.gate', h('form.gate-card', { onsubmit: async (e) => {
    e.preventDefault(); btn.disabled = true; err.textContent = '';
    const v = Object.fromEntries(new FormData(e.target));
    try { show({ ...d, ...(await api('POST', `${url}/start`, v)) }); } catch (x) { err.textContent = x.message; btn.disabled = false; }
  } }, h('h1', d.title), h('p.meta', `共 ${d.count} 題，四選一單選`),
  h('div.two', h('div', f('className', '班級', { placeholder: '例：201', maxlength: '20' })), h('div', f('seatNo', '座號', { placeholder: '例：5', inputmode: 'numeric', maxlength: '10' }))),
  f('name', '姓名', { maxlength: '30' }), err, btn,
  h('p.note', '每題選好後要按「確定」才會計分。作答過程會自動儲存。'))));
}

function quiz(d) {
  mountQuiz(root, {
    title: d.title, who: `${d.who.className} 班 ${d.who.seatNo} 號 ${d.who.name}`, questions: d.questions, answers: d.answers, current: d.current,
    adapter: {
      saveAnswer: (id, choice, confirmed) => api('PUT', `${url}/answers/${id}`, { choice, confirmed }, { keepalive: true }),
      savePosition: (index) => api('PUT', `${url}/position`, { index }, { keepalive: true }),
      submit: async () => show({ ...d, ...(await api('POST', `${url}/submit`, {})) }),
      onLocked: () => { toast('測驗已繳交，答案已鎖定'); load(); },
    },
  });
}

function result(d) {
  const r = d.result;
  window.scrollTo(0, 0);
  root.replaceChildren(h('div.result',
    h('section.result-top', h('h1', '已完成繳交'), h('p', `${d.title}`), h('p', `${d.who.className} 班 ${d.who.seatNo} 號 ${d.who.name}`),
      r.showScore ? h('p.score', String(r.score), h('small', `／${r.total} 分`)) : h('p.hold', '成績尚未公開，請等候老師公布'),
      r.showScore && h('p', `答對 ${r.correct}／${r.count} 題`),
      h('p.meta', `繳交時間 ${fmtTime(r.submittedAt)}`),
      !r.showAnswers && h('p.meta', r.answersAt ? `正確答案將於 ${fmtTime(r.answersAt)} 公布` : '正確答案尚未公布'),
      h('div.row.mid', h('button.btn', { onclick: load }, '重新整理'), h('button.btn', { onclick: async () => { try { await api('POST', `${url}/leave`, {}); load(); } catch (e) { toast(e.message, true); } } }, '換下一位同學作答'))),
    r.showAnswers && h('section', r.questions.map((q) => h('article.review', { class: q.correct ? 'ok' : 'no' },
      h('header', h('strong', `第 ${q.no} 題`), h('span.tag', { class: q.correct ? 'ok' : 'no' }, q.correct ? '答對' : q.choice ? (q.confirmed ? '答錯' : '未確認，不計分') : '未作答')),
      h('div.rich', { html: rich(q.stem) }),
      h('div.opts.static', q.options.map((t, i) => h('div.opt', { class: LETTERS[i] === q.answer ? 'right' : LETTERS[i] === q.choice ? 'wrong' : '' },
        h('span.key', LETTERS[i]), h('div.rich', { html: rich(t) }), LETTERS[i] === q.answer ? h('em', '正確答案') : LETTERS[i] === q.choice ? h('em', '你的答案') : null))))))));
}
load();
