import { api } from './common.js';

const code = document.getElementById('code'); const err = document.getElementById('err');
code.addEventListener('input', () => { code.value = code.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); err.textContent = ''; });
document.getElementById('join').addEventListener('submit', async (e) => {
  e.preventDefault();
  try { await api('GET', `/take/${encodeURIComponent(code.value)}`); location.href = `/t/${encodeURIComponent(code.value)}`; } catch (x) { err.textContent = x.message; code.focus(); }
});
