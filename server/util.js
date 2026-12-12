import os from 'node:os';
import { all } from './db.js';

export const LETTERS = ['A', 'B', 'C', 'D'];
export class HttpError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}
export const fail = (status, msg, extra) => { throw new HttpError(status, msg, extra); };
export const str = (v, max, label) => {
  if (typeof v !== 'string') fail(400, `${label}格式不正確`);
  if (v.length > max) fail(400, `${label}過長（上限 ${max} 字）`);
  return v;
};
export const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
// 同網路手機可用的網址；虛擬網卡（VirtualBox、WSL、Docker…）排到最後
export function lanUrls(port) {
  const virtual = (n, a) => /virtual|vethernet|wsl|docker|vmware|vbox|br-|tailscale|zerotier/i.test(n) || /^(192\.168\.56\.|169\.254\.)/.test(a);
  return Object.entries(os.networkInterfaces()).flatMap(([n, l]) => l.filter((i) => i.family === 'IPv4' && !i.internal).map((i) => ({ a: i.address, v: virtual(n, i.address) })))
    .sort((x, y) => x.v - y.v).map((x) => `http://${x.a}:${port}`);
}
export const selectedQuestions = (examId) => all('SELECT * FROM questions WHERE exam_id=? AND selected=1 ORDER BY position, id', examId);
