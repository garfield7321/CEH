import crypto from 'node:crypto';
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
// 該份作答的題目與順序：各自抽題時依作答紀錄，否則全班相同
export async function attemptQuestions(at) {
  if (!at.question_ids) return selectedQuestions(at.exam_id);
  const ids = JSON.parse(at.question_ids);
  const qs = await all(`SELECT * FROM questions WHERE exam_id=? AND id IN (${ids.map(() => '?').join(',')})`, at.exam_id, ...ids);
  const by = new Map(qs.map((q) => [q.id, q]));
  return ids.map((id) => by.get(id)).filter(Boolean);
}
export function sample(list, n) {
  const a = [...list];
  for (let i = 0; i < Math.min(n, a.length); i++) { const j = crypto.randomInt(i, a.length); [a[i], a[j]] = [a[j], a[i]]; }
  return a.slice(0, n);
}
export function parseRanges(text) {
  const out = [];
  for (const part of str(text ?? '', 500, '題號範圍').normalize('NFKC').replace(/\s*[-~–—至到]\s*/g, '-').split(/[\s,、;]+/).filter(Boolean)) {
    const m = part.match(/^(\d{1,5})(?:-(\d{1,5}))?$/) || fail(400, `看不懂「${part}」，請輸入題號範圍，例如 1-100, 250-300`);
    const a = Number(m[1]); const b = Number(m[2] ?? m[1]);
    if (a > b) fail(400, `範圍「${part}」的起始題號大於結束題號`);
    out.push([a, b]);
  }
  return out.length ? out : fail(400, '請輸入題號範圍，例如 1-100');
}
