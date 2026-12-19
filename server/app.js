import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import express from 'express';
import { HttpError, lanUrls } from './util.js';
import { isCloud } from './db.js';
import { student } from './student.js';
import { practice } from './practice.js';
import { teacher, MAX_PDF } from './teacher.js';

const require = createRequire(import.meta.url);
const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');

export const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use((req, res, next) => {
  res.set({
    'Content-Security-Policy': "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; worker-src 'self' blob:; frame-ancestors 'none'; object-src 'none'; base-uri 'self'",
    'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin',
  });
  next();
});
app.use('/vendor/katex', express.static(path.dirname(require.resolve('katex/dist/katex.min.js')), { maxAge: '7d' }));
app.use('/vendor/pdfjs', express.static(path.dirname(require.resolve('pdfjs-dist/package.json')), { maxAge: '7d' }));
app.use(express.static(PUBLIC, { index: false, setHeaders: (r) => r.set('Cache-Control', 'no-cache') }));
app.get('/', (q, r) => r.sendFile(path.join(PUBLIC, 'index.html')));
app.get('/t/:code', (q, r) => r.sendFile(path.join(PUBLIC, 'take.html')));
app.get('/p/:code', (q, r) => r.sendFile(path.join(PUBLIC, 'practice.html')));
app.get('/teacher', (q, r) => r.sendFile(path.join(PUBLIC, 'teacher.html')));
app.get('/healthz', (q, r) => r.send('ok'));

const api = express.Router();
app.use('/api', api);
api.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  // 跨站表單無法帶自訂標頭，藉此阻擋 CSRF
  if (!['GET', 'HEAD'].includes(req.method) && req.get('X-Requested-With') !== 'quiz') return next(new HttpError(403, '請求來源不正確'));
  next();
});
api.use(express.json({ limit: '1mb' }));
api.get('/config', (req, res) => {
  const host = req.headers.host || '';
  res.json({
    needSignupCode: !!process.env.TEACHER_SIGNUP_CODE,
    lan: /^(localhost|127\.|\[::1\])/.test(host) ? lanUrls(host.split(':').pop()) : [],
    // Render 免費主機的磁碟會在重啟後清空，未接雲端資料庫時提醒教師
    ephemeral: !!process.env.RENDER && !isCloud,
  });
});
api.use(student);
api.use(practice);
api.use(teacher);
api.use((req, res, next) => next(new HttpError(404, '找不到此功能')));

app.use((req, res) => res.status(404).sendFile(path.join(PUBLIC, 'index.html')));
app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  if (err.code === 'LIMIT_FILE_SIZE') err = new HttpError(413, `檔案過大，上限 ${MAX_PDF / 1048576} MB`);
  const status = err.status || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ error: status >= 500 ? '伺服器發生錯誤，請稍後再試' : err instanceof HttpError ? err.message : '請求格式不正確', ...err.extra });
});
