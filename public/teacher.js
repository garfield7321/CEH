import { api, h, rich, toast, guard, dialog, confirmBox, LETTERS, fmtTime } from './common.js';
import { mountQuiz } from './quiz.js';
import { PdfPane } from './pdfpane.js';

const app = document.getElementById('app');
const FIELDS = ['stem', 'opt_a', 'opt_b', 'opt_c', 'opt_d'];
const STATUS = { draft: '編輯中', published: '進行中', closed: '已結束' };
let me = null;
let leave = async () => {}; // 離開目前畫面前要做的事（儲存編輯中的題目、停止輪詢）

const top = (...kids) => h('header.top', h('a.brand', { href: '#/' }, '題本線上作答'), h('div.grow'), kids, me && h('span.who', `${me.name} 老師`),
  me && h('button.btn.small', { onclick: guard(async () => { await leave(); await api('POST', '/auth/logout', {}); me = null; location.hash = '#/'; route(); }) }, '登出'));

let routing = Promise.resolve();
function route() {
  routing = routing.then(async () => {
    await leave(); leave = async () => {};
    if (!me) { try { me = await api('GET', '/auth/me'); } catch (e) { return authView(e.status === 401 ? '' : e.message); } }
    const m = location.hash.match(/^#\/exam\/(\d+)(?:\/(\w+))?/);
    try { if (m) await examView(+m[1], m[2]); else await listView(); } catch (e) {
      if (e.status === 401) { me = null; return authView(''); }
      app.replaceChildren(top(), h('main.page', h('p', e.message), h('a.btn', { href: '#/' }, '回試卷列表')));
      console.error(e);
    }
    return undefined;
  });
  return routing;
}
addEventListener('hashchange', route);

/* ───────── 登入 ───────── */
async function authView(msg, mode = 'login') {
  const cfg = await api('GET', '/config').catch(() => ({}));
  const reg = mode === 'register';
  const err = h('p.err', { role: 'alert' }, msg || '');
  const f = (id, label, attrs) => [h('label', { for: id }, label), h('input', { id, name: id, required: true, ...attrs })];
  app.replaceChildren(h('main.gate', h('form.gate-card', { onsubmit: async (e) => {
    e.preventDefault(); err.textContent = '';
    try { await api('POST', reg ? '/auth/register' : '/auth/login', Object.fromEntries(new FormData(e.target))); route(); } catch (x) { err.textContent = x.message; }
  } }, h('h1', reg ? '建立教師帳號' : '教師登入'),
  f('username', '帳號', { autocomplete: 'username', autocapitalize: 'off', spellcheck: 'false' }),
  reg && f('name', '姓名', { autocomplete: 'name' }),
  f('password', '密碼', { type: 'password', autocomplete: reg ? 'new-password' : 'current-password', ...(reg ? { minlength: '8', placeholder: '至少 8 個字元' } : {}) }),
  reg && cfg.needSignupCode && f('signupCode', '教師註冊碼', { autocomplete: 'off' }),
  err, h('button.btn.primary.big', reg ? '建立帳號' : '登入'),
  h('button.link', { type: 'button', onclick: () => authView('', reg ? 'login' : 'register') }, reg ? '已有帳號，改為登入' : '第一次使用，建立帳號'))),
  h('p.gate-foot', '我是學生，', h('a', { href: '/' }, '輸入測驗代碼')));
}

/* ───────── 試卷列表 ───────── */
async function listView() {
  const [exams, cfg] = await Promise.all([api('GET', '/exams'), api('GET', '/config')]);
  document.title = '我的試卷｜教師端';
  app.replaceChildren(top(), h('main.page',
    cfg.ephemeral ? h('p.banner', '注意：此網站尚未連接雲端資料庫，主機重新啟動後試卷與成績會消失。請先依說明文件設定雲端資料庫再正式使用。') : '',
    h('div.row.between', h('h1', '我的試卷'), h('button.btn.primary', { onclick: createExam }, '建立試卷')),
    exams.length ? h('ul.exams', exams.map((e) => h('li', h('a', { href: `#/exam/${e.id}` },
      h('span.tag', { class: e.status }, STATUS[e.status]), h('strong', e.title),
      h('span.meta', e.status === 'draft' ? (e.pick_mode === 'manual' ? `已選 ${e.selected_count}／${e.question_count} 題` : `從 ${e.selected_count} 題中每人隨機 ${e.question_count} 題`) : `${e.question_count} 題，代碼 ${e.code}，已繳交 ${e.submitted_count}／${e.attempt_count} 人`)),
    h('button.btn.small.ghost', { 'aria-label': `刪除 ${e.title}`, onclick: guard(async () => {
      if (!await confirmBox('刪除試卷', `「${e.title}」的題目、PDF 與 ${e.attempt_count} 筆作答紀錄都會刪除，無法復原。`, '刪除試卷', true)) return;
      await api('DELETE', `/exams/${e.id}`); listView();
    }) }, '刪除'))))
      : h('div.empty', h('p', '還沒有試卷。建立試卷後，上傳 PDF 題本就能開始選題。'), h('button.btn.primary', { onclick: createExam }, '建立第一份試卷'))));
}
function createExam() {
  const d = dialog(h('form', { onsubmit: guard(async (e) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(e.target));
    const r = await api('POST', '/exams', { title: v.title, question_count: Number(v.question_count) });
    d.close(); location.hash = `#/exam/${r.id}`;
  }) }, h('h2', '建立試卷'), h('label', { for: 'nt' }, '試卷名稱'), h('input', { id: 'nt', name: 'title', required: true, maxlength: '100', placeholder: '例：資訊安全 第一次小考' }),
  h('label', { for: 'nc' }, '題數'), h('input', { id: 'nc', name: 'question_count', type: 'number', min: '1', max: '500', step: '1', value: '20', required: true }),
  h('p.note', '發布前都可以修改。'),
  h('div.row.end', h('button.btn', { type: 'button', onclick: () => d.close() }, '取消'), h('button.btn.primary', '建立試卷'))));
}

/* ───────── 單份試卷 ───────── */
async function examView(id, tab) {
  let S = await api('GET', `/exams/${id}`);
  const E = () => S.exam;
  const draft = E().status === 'draft';
  const tabs = draft ? { import: '匯入 PDF', edit: '校對與選題', order: '排序與配分', publish: '設定與發布', practice: '練習模式' } : { run: '測驗連結', results: '作答與成績', practice: '練習模式' };
  if (!tabs[tab]) tab = draft ? (S.questions.length ? 'edit' : 'import') : 'run';
  document.title = `${E().title}｜教師端`;
  let sel = S.questions.filter((q) => q.selected).sort((a, b) => a.position - b.position || a.id - b.id).map((q) => q.id);
  const byId = () => new Map(S.questions.map((q) => [q.id, q]));

  const counter = h('span.counter');
  const each = () => E().pick_mode !== 'manual'; // 每位學生各自抽題
  const paintCounter = () => {
    counter.textContent = each() ? `從 ${sel.length} 題中每人隨機 ${E().question_count} 題` : `已選 ${sel.length}／${E().question_count} 題`;
    counter.className = `counter ${(each() ? sel.length >= E().question_count : sel.length === E().question_count) ? 'ok' : 'warn'}`;
  };
  let saving = Promise.resolve();
  const saveSel = () => { paintCounter(); saving = saving.then(() => api('PUT', `/exams/${id}/selection`, { ids: sel })).catch((e) => toast(e.message, true)); return saving; };
  const reload = async () => { S = await api('GET', `/exams/${id}`); sel = S.questions.filter((q) => q.selected).sort((a, b) => a.position - b.position || a.id - b.id).map((q) => q.id); paintCounter(); };
  leave = () => saving;

  const body = h('div.tabbody');
  app.replaceChildren(top(), h('div.exam-bar',
    h('div.row.between',
      h('div.exam-name', h('a', { href: '#/', 'aria-label': '回試卷列表' }, '試卷'), h('span', '／'), h('strong', E().title), h('span.tag', { class: E().status }, STATUS[E().status]),
        h('button.link', { onclick: editExam }, draft ? '修改名稱與題數' : '修改名稱')),
      draft && h('div.row', counter, h('button.btn.small', { onclick: guard(preview) }, '學生視角預覽'))),
    h('nav.tabs', Object.entries(tabs).map(([k, v]) => h('a', { href: `#/exam/${id}/${k}`, 'aria-current': k === tab ? 'page' : undefined }, v)))), body);
  paintCounter();
  await ({ import: importTab, edit: editTab, order: orderTab, publish: publishTab, run: runTab, results: resultsTab, practice: practiceTab })[tab]();

  function editExam() {
    const d = dialog(h('form', { onsubmit: guard(async (e) => {
      e.preventDefault(); const v = Object.fromEntries(new FormData(e.target));
      await api('PATCH', `/exams/${id}`, { title: v.title, ...(draft ? { question_count: Number(v.question_count) } : {}) });
      d.close(); route();
    }) }, h('h2', draft ? '修改名稱與題數' : '修改名稱'), h('label', { for: 'et' }, '試卷名稱'), h('input', { id: 'et', name: 'title', required: true, maxlength: '100', value: E().title }),
    draft && [h('label', { for: 'ec' }, '題數'), h('input', { id: 'ec', name: 'question_count', type: 'number', min: '1', max: '500', step: '1', required: true, value: String(E().question_count) })],
    h('div.row.end', h('button.btn', { type: 'button', onclick: () => d.close() }, '取消'), h('button.btn.primary', '儲存'))));
  }

  async function preview() {
    await leave(); await reload();
    if (!sel.length) return toast('尚未選題，無法預覽', true);
    const m = byId(); const box = h('div');
    const d = dialog([h('div.row.between.preview-bar', h('strong', '學生視角預覽'), h('span.meta', each() ? '隨機抽題範例，作答不會被儲存' : '作答不會被儲存'), h('button.btn.small', { onclick: () => d.close() }, '關閉預覽')), box], { wide: true });
    const show = each() ? sel.map((i) => [Math.random(), i]).sort((a, b) => a[0] - b[0]).slice(0, E().question_count).map((x) => x[1]) : sel;
    const questions = show.map((i, n) => { const q = m.get(i); return { id: q.id, no: n + 1, stem: q.stem, options: LETTERS.map((k) => q[`opt_${k.toLowerCase()}`]) }; });
    const ok = async () => {};
    mountQuiz(box, { title: E().title, who: '預覽', questions, answers: {}, adapter: { saveAnswer: ok, savePosition: ok, submit: async () => { box.replaceChildren(h('div.empty', h('p', '預覽結束。正式測驗時，學生會在這裡看到繳交結果。'))); } } });
  }

  /* 匯入 */
  async function importTab() {
    const list = h('div.pdfs');
    let timer;
    leave = async () => { clearTimeout(timer); await saving; };
    const draw = () => {
      list.replaceChildren(...(S.pdfs.length ? S.pdfs.map((p) => h('div.pdf', { class: p.status },
        h('div', h('strong', p.filename), h('p.meta', p.status === 'processing' ? `辨識中 ${p.progress}%${p.pages ? `（共 ${p.pages} 頁）` : ''}` : p.message), p.status === 'processing' && h('progress', { max: 100, value: p.progress })),
        h('div.row', p.status === 'done' && h('a.btn.small.primary', { href: `#/exam/${id}/edit` }, '校對題目'),
          p.status === 'done' && h('button.btn.small', { onclick: () => pasteKey(p) }, '貼上答案'),
          p.status === 'error' && h('button.btn.small.primary', { onclick: guard(async () => { await api('POST', `/pdfs/${p.id}/retry`); await reload(); importTab(); }) }, '重新匯入'),
          p.status !== 'processing' && h('button.btn.small.ghost', { onclick: guard(async () => {
            const n = S.questions.filter((q) => q.pdf_id === p.id).length;
            if (!await confirmBox('刪除 PDF', `「${p.filename}」及由它匯入的 ${n} 題都會刪除，無法復原。`, '刪除', true)) return;
            await api('DELETE', `/pdfs/${p.id}`); await reload(); importTab();
          }) }, '刪除')))) : [h('p.meta', '尚未上傳 PDF。')]));
    };
    const poll = async () => {
      if (!S.pdfs.some((p) => p.status === 'processing')) return;
      timer = setTimeout(async () => { try { const n = S.pdfs.length; await reload(); draw(); if (S.pdfs.length !== n) return; } catch { /* 稍後再試 */ } poll(); }, 2500);
    };
    const books = S.pdfs.filter((p) => p.status === 'done' && S.questions.some((q) => q.pdf_id === p.id));
    const file = h('input', { id: 'file', name: 'file', type: 'file', accept: 'application/pdf,.pdf', required: true });
    const btn = h('button.btn.primary', '上傳並擷取題目');
    body.replaceChildren(h('main.page.narrow',
      h('form.panel', { onsubmit: guard(async (e) => {
        e.preventDefault(); btn.disabled = true; btn.textContent = '上傳中…';
        try { const fd = new FormData(e.target); fd.delete('file'); fd.append('file', file.files[0]); await api('POST', `/exams/${id}/pdfs`, fd); await reload(); } finally { btn.disabled = false; btn.textContent = '上傳並擷取題目'; }
        importTab();
      }) }, h('h2', '上傳 PDF 題本'),
      h('label', { for: 'file' }, 'PDF 檔案（上限 40 MB）'), file,
      h('div.two', h('div', h('label', { for: 'from' }, '起始頁（選填）'), h('input', { id: 'from', name: 'from', type: 'number', min: '1' })), h('div', h('label', { for: 'to' }, '結束頁（選填）'), h('input', { id: 'to', name: 'to', type: 'number', min: '1' }))),
      books.length > 0 && [h('label', { for: 'af' }, '檔案內容'), h('select', { id: 'af', name: 'answersFor' }, h('option', { value: '' }, '題本（擷取題目）'), books.map((p) => h('option', { value: String(p.id) }, `答案檔，套用到「${p.filename}」`)))],
      h('p.note', '掃描版會自動使用文字辨識（OCR），每頁約需數秒。可重複上傳，從多份 PDF 選題。原始 PDF 只有您看得到。'), btn),
      list, h('div.row', h('button.btn', { onclick: guard(addQuestion) }, '不使用 PDF，手動新增題目'))));
    draw(); poll();
  }
  function pasteKey(p) {
    const ta = h('textarea', { rows: 6, placeholder: '1.A 2.C 3.B\n或 1-5 ACBDA\n或 ACBDA…' });
    const d = dialog([h('h2', '貼上答案'), h('p.meta', `套用到「${p.filename}」中尚未校對的題目，套用後仍須逐題確認。`), ta, h('div.row.end', h('button.btn', { onclick: () => d.close() }, '取消'), h('button.btn.primary', { onclick: guard(async () => {
      const r = await api('POST', `/exams/${id}/answer-key`, { pdf_id: p.id, text: ta.value }); d.close(); toast(`讀取 ${r.found} 個答案，已套用 ${r.applied} 題`); await reload();
    }) }, '套用答案'))]);
  }
  async function addQuestion() {
    const r = await api('POST', `/exams/${id}/questions`, {});
    sessionStorage.setItem(`q${id}`, r.id);
    if (tab === 'edit') await reload(); else location.hash = `#/exam/${id}/edit`;
    return r.id;
  }

  /* 校對與選題 */
  async function editTab() {
    let cur = null; let form = null; let filter = 'all';
    const listEl = h('div.qlist'); const editor = h('section.editor');
    const pane = new PdfPane({ onCrop: guard(async (blob) => { const r = await api('POST', `/exams/${id}/images`, blob); insert(`![圖片](img:${r.id})`, true); toast('已將擷取的圖片插入題目'); }) });
    const search = h('input', { type: 'search', placeholder: '搜尋題號或文字', 'aria-label': '搜尋題目', oninput: () => drawList() });
    const bad = (q) => q.issues.some((i) => i.level === 'error') && !q.reviewed;
    const tests = { all: () => true, bad, todo: (q) => !q.reviewed, sel: (q) => sel.includes(q.id), seltodo: (q) => sel.includes(q.id) && !q.reviewed };
    const names = { all: '全部', bad: '需修正', todo: '待校對', sel: '已選', seltodo: '已選待校對' };
    const filters = h('div.filters');
    const shown = () => { const k = search.value.trim().toLowerCase(); return S.questions.filter((q) => tests[filter](q) && (!k || String(q.source_no) === k || FIELDS.some((f) => q[f].toLowerCase().includes(k)))); };
    /* 選題模式 */
    const MODES = { manual: '老師選題', random: '隨機選題', range: '指定範圍隨機' };
    let mode = E().pick_mode;
    const ranges = h('input', { id: 'rg', placeholder: '例如 1-100, 250-300', autocomplete: 'off', value: localStorage.getItem(`range${id}`) || '' });
    const books = S.pdfs.filter((p) => S.questions.some((q) => q.pdf_id === p.id));
    const book = h('select', { 'aria-label': '題本' }, h('option', { value: '' }, '所有題本'), books.map((p) => h('option', { value: String(p.id) }, p.filename)));
    const only = h('input', { type: 'checkbox' });
    const modeBox = h('div.modes');
    const apply = guard(async () => {
      if (mode === 'range' && !ranges.value.trim()) { ranges.focus(); return toast('請輸入題號範圍，例如 1-100', true); }
      if (sel.length && !await confirmBox(mode === 'manual' ? '改用老師選題' : '套用抽題範圍', mode === 'manual' ? '會改成全班同一份題目，並清空目前的抽題範圍，由您重新勾選。已校對的內容會保留。' : `目前選取的 ${sel.length} 題會換成新的抽題範圍。已校對的內容會保留。`, '套用')) return;
      await flush(); await saving;
      const r = await api('POST', `/exams/${id}/pick`, { mode, ranges: ranges.value, pdf_id: Number(book.value) || null, reviewed_only: only.checked });
      localStorage.setItem(`range${id}`, ranges.value);
      await reload(); search.value = '';
      filter = mode === 'manual' ? 'all' : S.questions.some(tests.seltodo) ? 'seltodo' : 'sel';
      drawModes(); drawList(); await open(shown()[0]?.id, true);
      toast(mode === 'manual' ? '已改為全班同一份題目，請勾選題目' : `已設定：每位學生從 ${r.pool} 題中隨機抽 ${E().question_count} 題`);
    });
    function drawModes() {
      const on = mode === E().pick_mode; const n = E().question_count;
      modeBox.replaceChildren(h('div.seg', { role: 'group', 'aria-label': '選題模式' }, Object.entries(MODES).map(([k, v]) => h('button', { type: 'button', 'aria-pressed': String(k === mode), onclick: () => { mode = k; drawModes(); } }, v))),
        ...(mode === 'manual' ? [h('p.meta', on ? '全班同一份題目。在下方清單勾選要用的題目。' : '全班同一份題目，由您勾選。'), ...(on ? [] : [h('button.btn.small.primary', { type: 'button', onclick: apply }, '改用老師選題')])] : [
          h('p.meta', `每位學生開始作答時，各自隨機抽 ${n} 題，題目與順序都不同。`),
          ...(mode === 'range' ? [h('label', { for: 'rg' }, '題號範圍'), ranges, ...(books.length > 1 ? [book] : [])] : []),
          h('label.check', only, '只用已校對的題目'),
          h('button.btn.small.primary', { type: 'button', onclick: apply }, on ? '重新套用' : mode === 'range' ? '套用指定範圍隨機' : '套用隨機選題'),
          h('p.meta', on ? '已套用。下方打勾的題目都可能被抽到，不想用的可取消勾選。' : '尚未套用。內容需修正的題目不會列入。')]));
    }
    function drawList() {
      filters.replaceChildren(...Object.entries(names).map(([k, v]) => h('button', { type: 'button', 'aria-pressed': String(k === filter), onclick: () => { filter = k; drawList(); } }, `${v} ${S.questions.filter(tests[k]).length}`)));
      const qs = shown();
      listEl.replaceChildren(...(qs.length ? qs.map(row) : [h('p.empty', S.questions.length ? '沒有符合條件的題目。' : '還沒有題目，請先匯入 PDF 或新增題目。')]));
    }
    function row(q) {
      const label = q.source_no ? `第 ${q.source_no} 題` : '自建題';
      return h('div.qrow', { class: q.id === cur ? 'on' : '', 'data-id': String(q.id) },
        h('input', { type: 'checkbox', checked: sel.includes(q.id), 'aria-label': `選入試卷：${label}`, onchange: (e) => { if (e.target.checked) sel.push(q.id); else sel = sel.filter((i) => i !== q.id); saveSel(); drawFilters(); } }),
        h('button.qopen', { type: 'button', onclick: guard(() => open(q.id)) }, h('span.qmeta', h('b', label), q.source_page && h('span', `p.${q.source_page}`), h('span.tag', { class: q.reviewed ? 'ok' : bad(q) ? 'no' : 'warn' }, q.reviewed ? '已校對' : bad(q) ? '待校對・需修正' : '待校對'), q.answer && h('span', `答 ${q.answer}`)),
          h('span.qtext', q.stem.replace(/!\[.*?\]\(.*?\)/g, '［圖］').replace(/```/g, '').slice(0, 90) || '（題幹空白）')));
    }
    const drawFilters = () => { [...filters.children].forEach((b, i) => { const k = Object.keys(names)[i]; b.textContent = `${names[k]} ${S.questions.filter(tests[k]).length}`; }); };
    const updateRow = (q) => { listEl.querySelector(`[data-id="${q.id}"]`)?.replaceWith(row(q)); drawFilters(); };

    let active = null;
    function insert(text, block) {
      const t = active?.isConnected ? active : form?.querySelector('[name=stem]');
      if (!t) return;
      const [a, b] = [t.selectionStart, t.selectionEnd];
      const pre = block && a > 0 && t.value[a - 1] !== '\n' ? '\n' : '';
      const post = block && t.value[b] && t.value[b] !== '\n' ? '\n' : '';
      t.setRangeText(pre + text + post, a, b, 'end'); t.dispatchEvent(new Event('input', { bubbles: true })); t.focus();
    }
    const around = (pre, post, sample) => () => {
      const t = active?.isConnected ? active : form.querySelector('[name=stem]');
      insert(pre + (t.value.slice(t.selectionStart, t.selectionEnd) || sample) + post, pre.includes('\n'));
    };
    const values = () => ({ ...Object.fromEntries(FIELDS.map((f) => [f, form.elements[f].value])), answer: form.elements.answer.value || null });
    async function flush(extra) {
      if (!form || !cur) return null;
      const q = byId().get(cur); if (!q) return null;
      const v = values();
      const patch = Object.fromEntries(Object.entries(v).filter(([k, x]) => x !== q[k]));
      if (!Object.keys(patch).length && !extra) return q;
      const n = await api('PATCH', `/questions/${cur}`, { ...patch, ...extra });
      Object.assign(q, n, { selected: q.selected, position: q.position }); updateRow(q);
      return q;
    }
    leave = async () => { pane.destroy(); await flush().catch((e) => toast(e.message, true)); await saving; };

    async function open(qid, skipSave) {
      if (!skipSave) await flush();
      const q = byId().get(qid);
      if (!q) { form = null; cur = null; editor.replaceChildren(h('p.empty', '從左側選擇題目開始校對。')); return; }
      cur = qid; sessionStorage.setItem(`q${id}`, qid);
      listEl.querySelectorAll('.on').forEach((e) => e.classList.remove('on'));
      const r = listEl.querySelector(`[data-id="${qid}"]`); r?.classList.add('on'); r?.scrollIntoView({ block: 'nearest' });
      const pv = h('div.pv'); const state = h('span.meta');
      const paint = () => { const v = values(); pv.innerHTML = `<div class="rich">${rich(v.stem)}</div>${LETTERS.map((k) => `<div class="opt ${v.answer === k ? 'right' : ''}"><span class="key">${k}</span><div class="rich">${rich(v[`opt_${k.toLowerCase()}`])}</div></div>`).join('')}`; };
      const ta = (name, rows) => h('textarea', { name, rows, value: q[name], spellcheck: 'false', onfocus: (e) => { active = e.target; } });
      const pick = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: guard(async () => { const f = pick.files[0]; if (!f) return; const res = await api('POST', `/exams/${id}/images`, f); insert(`![圖片](img:${res.id})`, true); pick.value = ''; }) });
      form = h('form', { onsubmit: guard(async (e) => {
        e.preventDefault();
        const list = shown(); const at = list.findIndex((x) => x.id === cur);
        await flush({ reviewed: true }); toast('已標為已校對');
        const next = [...list.slice(at + 1), ...list.slice(0, Math.max(at, 0))].find((x) => !x.reviewed);
        if (next) await open(next.id, true); else await open(cur, true);
      }), oninput: () => { paint(); state.textContent = '有未儲存的修改'; } },
      h('div.row.between', h('h2', q.source_no ? `原題號 ${q.source_no}（第 ${q.source_page} 頁）` : '自建題'), h('span.tag', { class: q.reviewed ? 'ok' : 'warn' }, q.reviewed ? '已校對' : '待校對')),
      !q.reviewed && q.issues.length > 0 && h('ul.issues', q.issues.map((i) => h('li', { class: i.level }, i.msg))),
      h('div.tools', h('button', { type: 'button', onclick: around('```\n', '\n```', '程式碼') }, '程式碼'), h('button', { type: 'button', onclick: around('\\(', '\\)', 'x^2') }, '公式'),
        h('button', { type: 'button', onclick: () => insert('| 欄一 | 欄二 |\n| --- | --- |\n| 1 | 2 |', true) }, '表格'), h('button', { type: 'button', onclick: () => pick.click() }, '上傳圖片'), pick, h('span.meta', '插入到游標所在欄位')),
      h('label', { for: 'f-stem' }, '題幹'), Object.assign(ta('stem', 7), { id: 'f-stem' }),
      h('fieldset', h('legend', '選項（點選左側字母設定正確答案）'), LETTERS.map((k) => h('div.optedit',
        h('label.ans', h('input', { type: 'radio', name: 'answer', value: k, checked: q.answer === k, 'aria-label': `${k} 為正確答案` }), h('span', k)), Object.assign(ta(`opt_${k.toLowerCase()}`, 2), { ariaLabel: `選項 ${k}` })))),
      q.answer_source === 'pdf' && !q.reviewed && h('p.note', `答案 ${q.answer} 由 PDF 擷取，請確認。`),
      q.note && h('details', h('summary', '原題附註（僅教師可見）'), h('pre.notebox', q.note)),
      h('div.row.save-row', h('button.btn.primary', q.reviewed ? '儲存並維持已校對' : '確認校對，下一題'),
        h('button.btn', { type: 'button', onclick: guard(async () => { await flush(); await open(cur, true); toast('已儲存'); }) }, '儲存'),
        h('button.btn.ghost', { type: 'button', onclick: guard(async () => {
          if (!await confirmBox('刪除題目', '這一題會從本試卷的題庫移除，無法復原。', '刪除', true)) return;
          await api('DELETE', `/questions/${cur}`); const gone = cur; form = null; cur = null; sel = sel.filter((i) => i !== gone); await saveSel(); await reload(); drawList(); open(shown()[0]?.id);
        }) }, '刪除'), state),
      h('h3', '顯示效果'), pv);
      editor.replaceChildren(form); paint(); editor.scrollTop = 0;
      pane.show(q.pdf_id, q.source_page);
    }

    pane.setPdfs(S.pdfs);
    body.replaceChildren(h('div.work', h('section.side', h('div.side-head', modeBox, h('div.row', search, h('button.btn.small', { onclick: guard(async () => { await flush(); const n = await addQuestion(); filter = 'all'; search.value = ''; drawList(); open(n, true); }) }, '新增題目')), filters), listEl), editor, pane.el));
    drawModes(); drawList();
    const want = Number(sessionStorage.getItem(`q${id}`));
    open(byId().has(want) ? want : S.questions[0]?.id);
  }

  /* 排序與配分 */
  async function orderTab() {
    if (each()) return void body.replaceChildren(h('main.page', h('section.panel', h('h2', '每位學生的題目與順序都不同'), h('p', `學生開始作答時，系統會從 ${sel.length} 題中隨機抽出 ${E().question_count} 題並打亂順序，各題等權計分，滿分 100 分，所以不需要排序與配分。`), h('a.btn', { href: `#/exam/${id}/edit` }, '更改選題模式'))));
    const list = h('ol.order'); const sum = h('span.meta'); const m = byId(); let drag = null;
    const custom = () => E().score_mode === 'custom';
    const move = (from, to) => { if (to < 0 || to >= sel.length || from === to) return; sel.splice(to, 0, sel.splice(from, 1)[0]); draw(); saveSel(); };
    const paintSum = () => { const n = Math.round(sel.reduce((s, i) => s + m.get(i).points, 0) * 100) / 100; sum.textContent = custom() ? `配分合計 ${n}／100 分` : sel.length ? `每題 ${Math.round(10000 / sel.length) / 100} 分，滿分 100 分` : ''; sum.className = `meta ${custom() && n !== 100 ? 'warn-text' : ''}`; };
    function draw() {
      paintSum();
      list.replaceChildren(...sel.map((qid, i) => {
        const q = m.get(qid);
        const li = h('li', { draggable: 'true', ondragstart: () => { drag = i; li.classList.add('drag'); }, ondragend: () => { li.classList.remove('drag'); }, ondragover: (e) => e.preventDefault(), ondrop: (e) => { e.preventDefault(); if (drag !== null) move(drag, i); drag = null; } },
          h('b.no', String(i + 1)), h('span.qtext', q.stem.replace(/!\[.*?\]\(.*?\)/g, '［圖］').replace(/```/g, '').slice(0, 120) || '（題幹空白）'), !q.reviewed && h('span.tag.warn', '待校對'),
          custom() && h('label.pts', h('input', { type: 'number', min: '0', max: '100', step: 'any', value: String(q.points), 'aria-label': `第 ${i + 1} 題配分`, onchange: guard(async (e) => { const r = await api('PATCH', `/questions/${qid}`, { points: Number(e.target.value) }); q.points = r.points; paintSum(); }) }), '分'),
          h('span.mv', h('button', { type: 'button', 'aria-label': `第 ${i + 1} 題上移`, disabled: i === 0, onclick: () => move(i, i - 1) }, '上移'), h('button', { type: 'button', 'aria-label': `第 ${i + 1} 題下移`, disabled: i === sel.length - 1, onclick: () => move(i, i + 1) }, '下移'),
            h('button', { type: 'button', 'aria-label': `移除第 ${i + 1} 題`, onclick: () => { sel.splice(i, 1); draw(); saveSel(); } }, '移除')));
        return li;
      }));
      if (!sel.length) list.replaceChildren(h('p.empty', '尚未選題。請到「校對與選題」勾選題目。'));
    }
    const mode = h('select', { 'aria-label': '配分方式', onchange: guard(async () => {
      await api('PATCH', `/exams/${id}`, { score_mode: mode.value }); E().score_mode = mode.value;
      if (custom() && sel.length && sel.every((i) => !m.get(i).points)) await even();
      draw();
    }) }, h('option', { value: 'equal' }, '各題等權'), h('option', { value: 'custom' }, '自訂每題配分'));
    mode.value = E().score_mode;
    async function even() {
      const base = Math.floor(10000 / sel.length); const extra = 10000 - base * sel.length;
      for (const [i, qid] of sel.entries()) m.get(qid).points = (await api('PATCH', `/questions/${qid}`, { points: (base + (i < extra ? 1 : 0)) / 100 })).points;
      draw();
    }
    body.replaceChildren(h('main.page', h('div.row.between', h('div.row', mode, sum), h('button.btn.small', { onclick: guard(async () => { if (!custom()) return toast('各題等權時會自動平均配分'); return even(); }) }, '平均分配')), h('p.note', '拖曳或用按鈕調整順序，學生看到的題號會依此重新編號。'), list));
    draw();
  }

  /* 設定（發布前後共用） */
  function settingsForm() {
    const e = E(); const local = (iso) => { if (!iso) return ''; const d = new Date(iso); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16); };
    const at = h('input', { type: 'datetime-local', value: local(e.answer_release_at), 'aria-label': '答案公布時間' });
    const rel = h('select', { id: 'rel' }, h('option', { value: 'never' }, '暫不公布'), h('option', { value: 'now' }, '現在起公布（繳交後即可看到）'), h('option', { value: 'at' }, '指定時間公布'));
    rel.value = e.answer_release; const sync = () => { at.hidden = rel.value !== 'at'; }; rel.addEventListener('change', sync); sync();
    const show = h('input', { type: 'checkbox', checked: !!e.show_score });
    return h('form.panel', { onsubmit: guard(async (ev) => {
      ev.preventDefault();
      const v = { show_score: show.checked, answer_release: rel.value, answer_release_at: at.value ? new Date(at.value).toISOString() : null };
      await api('PATCH', `/exams/${id}`, v); toast('設定已儲存'); await reload();
    }) }, h('h2', '成績與答案公布'), h('label.check', show, '學生繳交後立即看到成績'), h('label', { for: 'rel' }, '正確答案'), rel, at,
    h('p.note', '公布後，只有已繳交的學生看得到答案。若還有同學在作答，建議先不要公布。'), h('button.btn', '儲存設定'));
  }

  async function publishTab() {
    await reload();
    const ps = S.problems;
    const btn = h('button.btn.primary.big', { onclick: guard(async () => {
      btn.disabled = true;
      try { await api('POST', `/exams/${id}/publish`, {}); toast('試卷已發布'); location.hash = `#/exam/${id}/run`; } catch (e) {
        btn.disabled = false; await publishTab(); throw e;
      }
    }) }, '發布試卷');
    body.replaceChildren(h('main.page.narrow', settingsForm(), h('section.panel', h('h2', '發布檢查'),
      ps.length ? [h('p.warn-text', '以下項目完成後才能發布：'), h('ul.problems', [...ps.slice(0, 100), ...(ps.length > 100 ? [{ msg: `另有 ${ps.length - 100} 項，請到「校對與選題」的「已選待校對」處理` }] : [])].map((p) => h('li', p.msg, p.id && h('a', { href: `#/exam/${id}/edit`, onclick: () => sessionStorage.setItem(`q${id}`, p.id) }, '前往修正'))))]
        : h('p.ok-text', each() ? `抽題範圍 ${sel.length} 題皆已校對，每位學生會隨機抽 ${E().question_count} 題，可以發布。` : `${sel.length} 題皆已校對，可以發布。`),
      h('p.note', '發布後題目會鎖定，並產生作答連結與測驗代碼。尚無學生作答前，可退回編輯。'), btn)));
  }

  /* 連結與 QR Code：測驗、練習共用 */
  async function shareBox(kind) {
    const drill = kind === 'practice'; const code = drill ? E().practice_code : E().code;
    const cfg = await api('GET', '/config'); const bases = [location.origin, ...cfg.lan];
    const box = h('div.share');
    const base = h('select', { 'aria-label': '連結網址', onchange: () => draw() }, bases.map((b) => h('option', { value: b }, b)));
    if (cfg.lan.length) base.value = cfg.lan[0];
    const draw = () => {
      const link = `${base.value}/${drill ? 'p' : 't'}/${code}`;
      box.replaceChildren(h('img.qr', { src: `/api/exams/${id}/qr.svg?kind=${kind}&base=${encodeURIComponent(base.value)}`, alt: `${drill ? '練習' : '作答'}連結 QR Code` }), h('div', h('p.meta', drill ? '練習代碼' : '測驗代碼'), h('p.bigcode', code), h('p.meta', drill ? '練習連結' : '作答連結'), h('p', h('a', { href: link, target: '_blank', rel: 'noopener' }, link)),
        h('button.btn.small', { onclick: guard(async () => { try { await navigator.clipboard.writeText(link); toast(`已複製${drill ? '練習' : '作答'}連結`); } catch { throw new Error('瀏覽器不允許自動複製，請手動選取連結'); } }) }, '複製連結')));
    };
    draw();
    return h('section.panel', cfg.lan.length > 0 && [h('p.note', '目前在本機執行。學生需與這台電腦在同一個網路，並使用下列網址。'), base], box);
  }

  /* 練習模式 */
  async function practiceTab() {
    const ready = S.questions.filter((q) => q.reviewed && q.answer).length; const e = E(); const on = e.practice !== 'off';
    const modes = { off: ['不開放', ''], auto: ['開放，測驗進行中自動暫停', '避免學生在測驗時利用練習查答案。'], always: ['一律開放', '測驗進行中也能練習，學生可能查到測驗題目的答案。'] };
    const save = guard(async (ev) => { ev.preventDefault(); await api('PATCH', `/exams/${id}`, { practice: new FormData(ev.target).get('practice') }); await reload(); await practiceTab(); toast('設定已儲存'); });
    const share = on && await shareBox('practice');
    body.replaceChildren(h('main.page.narrow', h('form.panel', { onsubmit: save }, h('h2', '學生練習模式'), h('p', `學生自己選範圍、題數或勾選題目，每題按「確定」後立即看到對錯與正確答案。題庫是已校對的 ${ready} 題，不限有沒有選入試卷。`),
      h('fieldset.kinds', h('legend', '是否開放'), Object.entries(modes).map(([k, [title, note]]) => h('label.kind', h('input', { type: 'radio', name: 'practice', value: k, checked: e.practice === k }), h('span', title, note && h('small.meta', note))))),
      h('p.note', '練習不需填寫姓名、不計入成績，也不會留下紀錄。進度與錯題只存在學生自己的裝置。'), h('button.btn.primary', '儲存設定')),
    e.practice === 'auto' && e.status === 'published' && h('p.warn-text', '測驗進行中，練習目前暫停。結束測驗後會自動恢復。'), share));
  }

  /* 已發布 */
  async function runTab() {
    const share = await shareBox('test');
    body.replaceChildren(h('main.page.narrow', share,
      h('section.panel', h('h2', E().status === 'published' ? '測驗進行中' : '測驗已結束'),
        h('div.row', E().status === 'published' ? h('button.btn.danger', { onclick: guard(async () => {
          if (!await confirmBox('結束測驗', '學生將無法再開始作答，作答中的試卷會立即收回並批改，未確認的答案不計分。', '結束並收卷', true)) return;
          const r = await api('POST', `/exams/${id}/close`, {}); toast(`測驗已結束，收回 ${r.collected} 份作答中的試卷`); route();
        }) }, '結束並收卷') : h('button.btn', { onclick: guard(async () => { await api('POST', `/exams/${id}/reopen`, {}); route(); }) }, '重新開放'),
        E().attempts === 0 && h('button.btn', { onclick: guard(async () => { await api('POST', `/exams/${id}/unpublish`, {}); location.hash = `#/exam/${id}/edit`; }) }, '退回編輯'))), settingsForm()));
  }

  async function resultsTab() {
    let timer; leave = async () => clearInterval(timer);
    const wrapEl = h('div'); let R = null;
    const draw = async () => {
      const n = await api('GET', `/exams/${id}/results`); if (JSON.stringify(n) === JSON.stringify(R)) return; R = n;
      const done = R.attempts.filter((a) => a.submitted_at); const avg = done.length ? Math.round(done.reduce((s, a) => s + a.score, 0) / done.length * 100) / 100 : null;
      const m = new Map(R.questions.map((q) => [q.id, q])); const from = (x) => { const q = m.get(x.qid); return q?.source_no ? `原題號 ${q.source_no}` : '自建題'; };
      wrapEl.replaceChildren(h('div.row.between', h('p', `已繳交 ${done.length} 人，作答中 ${R.attempts.length - done.length} 人${avg === null ? '' : `，平均 ${avg} 分`}`), h('div.row', h('a.btn.primary', { href: `/api/exams/${id}/results.csv`, download: '' }, '匯出 CSV'))),
        R.attempts.length ? h('div.tbl.grid', h('table', h('thead', h('tr', ['班級', '座號', '姓名', '總分', '繳交時間'].map((t) => h('th', t)), R.each ? Array.from({ length: R.count }, (_, i) => h('th.c', String(i + 1))) : R.questions.map((q) => h('th.c', { title: q.stem.slice(0, 80) }, String(q.no), h('small', q.answer))), h('th', '管理'))),
          h('tbody', R.attempts.map((a) => h('tr', h('td', a.class_name), h('td', a.seat_no), h('td', h('button.link', { onclick: () => detail(a) }, a.name)), h('td', h('b', a.submitted_at ? String(a.score) : '－')), h('td', a.submitted_at ? fmtTime(a.submitted_at) : '作答中'),
            a.answers.map((x) => h('td.c', { class: !a.submitted_at ? '' : x.correct ? 'ok' : 'no', title: [R.each && `${from(x)}，答案 ${m.get(x.qid)?.answer}`, x.choice && !x.confirmed && '已選但未確認'].filter(Boolean).join('；') }, x.choice ? (x.confirmed ? x.choice : `(${x.choice})`) : '－')),
            h('td.nowrap', !a.submitted_at && h('button.link', { onclick: guard(async () => { await api('POST', `/attempts/${a.id}/allow-resume`, {}); toast(`${a.name} 可在新裝置以相同班級、座號、姓名接續作答`); R = null; draw(); }) }, a.allow_resume ? '已允許換裝置' : '允許換裝置'),
              h('button.link.bad', { onclick: guard(async () => { if (!await confirmBox('刪除作答紀錄', `${a.class_name} 班 ${a.seat_no} 號 ${a.name} 的作答與成績會刪除，無法復原。刪除後該生可重新作答。`, '刪除', true)) return; await api('DELETE', `/attempts/${a.id}`); R = null; draw(); }) }, '刪除'))))))) : h('p.empty', '還沒有學生開始作答。'),
        h('p.note', `${R.each ? '每位學生的題目不同，欄位為該生的第幾題。' : ''}括號代表已選但未確認，不計分。點姓名可看逐題得分${R.each ? '與原題號' : ''}。`));
    };
    const detail = (a) => { const m = new Map(R.questions.map((q) => [q.id, q])); const d = dialog([h('h2', `${a.class_name} 班 ${a.seat_no} 號 ${a.name}`), h('p.meta', a.submitted_at ? `${a.score}／100 分，答對 ${a.correct_count} 題，${fmtTime(a.submitted_at)} 繳交` : '作答中'),
      h('div.tbl', h('table', h('thead', h('tr', ['題號', ...(R.each ? ['原題號'] : []), '作答', '正確答案', '得分'].map((t) => h('th', t)))), h('tbody', a.answers.map((x, i) => h('tr', h('td', String(i + 1)), R.each && h('td', { title: m.get(x.qid)?.stem }, String(m.get(x.qid)?.source_no ?? '自建')), h('td', x.choice ? x.choice + (x.confirmed ? '' : '（未確認）') : '未作答'), h('td', m.get(x.qid)?.answer), h('td', { class: x.correct ? 'ok' : 'no' }, a.submitted_at ? `${Math.round(x.earned * 100) / 100}／${Math.round(m.get(x.qid).points * 100) / 100}` : '－')))))),
      h('div.row.end', h('button.btn', { onclick: () => d.close() }, '關閉'))]); };
    body.replaceChildren(h('main.page.full', wrapEl)); await draw();
    timer = setInterval(() => draw().catch(() => {}), 5000);
  }
}
route();
