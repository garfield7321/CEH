import { api } from './common.js';

const code = document.getElementById('code'); const err = document.getElementById('err');
code.addEventListener('input', () => { code.value = code.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); err.textContent = ''; });
document.getElementById('join').addEventListener('submit', async (e) => {
  e.preventDefault();
  const c = encodeURIComponent(code.value);
  try { await api('GET', `/take/${c}`); location.href = `/t/${c}`; } catch (x) {
    err.textContent = x.message;
    if (x.status === 404) {
      try { await api('GET', `/practice/${c}`); location.href = `/p/${c}`; return; } catch (y) { err.textContent = y.status === 404 ? '找不到這個代碼，請確認後再試' : y.message; }
    }
    code.focus();
  }
});
