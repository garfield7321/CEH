// 共用工具：API、DOM、對話框、題目內容排版
export class ApiError extends Error { constructor(status, data) { super(data?.error || (status ? '操作失敗' : '無法連線到伺服器，請檢查網路')); this.status = status; this.data = data || {}; } }

export async function api(method, url, body, opts = {}) {
  const raw = body instanceof Blob || body instanceof FormData;
  let res;
  try {
    res = await fetch(`/api${url}`, {
      method, credentials: 'same-origin', keepalive: !!opts.keepalive,
      headers: { 'X-Requested-With': 'quiz', ...(body !== undefined && !raw ? { 'Content-Type': 'application/json' } : body instanceof Blob ? { 'Content-Type': body.type } : {}) },
      body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
    });
  } catch { throw new ApiError(0); }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data);
  return data;
}

/** h('button.btn.primary', {onclick}, '文字', child…) */
export function h(tag, props, ...kids) {
  const [name, ...cls] = tag.split('.');
  const el = document.createElement(name || 'div');
  if (cls.length) el.className = cls.join(' ');
  if (props && (typeof props !== 'object' || props instanceof Node || Array.isArray(props))) { kids.unshift(props); props = null; }
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className += ` ${v}`;
    else if (k === 'html') el.innerHTML = v;
    else if (k in el && !['list', 'form'].includes(k) && typeof v !== 'string') el[k] = v;
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(9).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

let toastTimer;
export function toast(msg, bad) {
  document.querySelector('.toast')?.remove();
  clearTimeout(toastTimer);
  document.body.append(h('div.toast', { class: bad ? 'bad' : '', role: 'status' }, msg));
  toastTimer = setTimeout(() => document.querySelector('.toast')?.remove(), bad ? 6000 : 2600);
}
export const guard = (fn) => async (...a) => { try { return await fn(...a); } catch (e) { toast(e.message, true); if (!(e instanceof ApiError)) console.error(e); } };

export function dialog(content, { wide, onclose } = {}) {
  const d = h('dialog', { class: wide ? 'wide' : '' }, content);
  d.addEventListener('close', () => { d.remove(); onclose?.(); });
  document.body.append(d);
  d.showModal();
  return d;
}
export function confirmBox(title, text, ok = '確定', danger = false) {
  return new Promise((done) => {
    let yes = false;
    const d = dialog([h('h2', title), h('p', { style: 'white-space:pre-line' }, text), h('div.row.end',
      h('button.btn', { onclick: () => d.close() }, '取消'),
      h('button.btn', { class: danger ? 'danger' : 'primary', onclick: () => { yes = true; d.close(); } }, ok))], { onclose: () => done(yes) });
  });
}

const esc = (s) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const math = (tex, display) => {
  try { return window.katex.renderToString(tex, { displayMode: display, throwOnError: false, trust: false }); } catch { return `<code>${esc(tex)}</code>`; }
};
function inline(s) {
  return s.split(/(`[^`\n]+`|\$\$[\s\S]+?\$\$|\\\([\s\S]+?\\\)|!\[[^\]]*\]\(img:\w{32}\))/g).map((p, i) => {
    if (!(i % 2)) return esc(p);
    if (p[0] === '`') return `<code>${esc(p.slice(1, -1))}</code>`;
    if (p[0] === '$') return math(p.slice(2, -2), true);
    if (p[0] === '\\') return math(p.slice(2, -2), false);
    const m = p.match(/!\[([^\]]*)\]\(img:(\w+)\)/);
    return `<img src="/api/images/${m[2]}" alt="${esc(m[1] || '題目附圖')}">`;
  }).join('');
}
/** 題目內容 → 安全的 HTML。支援 ```程式碼```、| 表格 |、\(公式\)、$$公式$$、![](img:…) */
export function rich(text) {
  return (text || '').split(/(```[^\n`]*\n[\s\S]*?\n?```)/g).map((part, i) => {
    if (i % 2) return `<pre><code>${esc(part.replace(/^```[^\n]*\n/, '').replace(/\n?```$/, ''))}</code></pre>`;
    const out = []; let para = []; let rows = [];
    const flushP = () => { const t = para.join('\n').replace(/^\n+|\n+$/g, ''); if (t) out.push(`<p>${inline(t)}</p>`); para = []; };
    const flushT = () => {
      if (!rows.length) return;
      const cells = rows.map((r) => r.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|')));
      const head = cells[1]?.every((c) => /^:?-{2,}:?$/.test(c));
      const tr = (r, t) => `<tr>${r.map((c) => `<${t}>${inline(c)}</${t}>`).join('')}</tr>`;
      out.push(`<div class="tbl"><table>${head ? tr(cells[0], 'th') : ''}${(head ? cells.slice(2) : cells).map((r) => tr(r, 'td')).join('')}</table></div>`);
      rows = [];
    };
    for (const l of part.split('\n')) if (/^\s*\|.*\|\s*$/.test(l)) { flushP(); rows.push(l); } else { flushT(); para.push(l); }
    flushP(); flushT();
    return out.join('');
  }).join('');
}
export const LETTERS = ['A', 'B', 'C', 'D'];
export const fmtTime = (iso) => (iso ? new Date(iso).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }) : '');
