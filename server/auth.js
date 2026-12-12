import crypto from 'node:crypto';
import { get, run } from './db.js';

export const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
export const newToken = () => crypto.randomBytes(32).toString('base64url');

export function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  return new Promise((ok, no) => crypto.scrypt(pw, salt, 32, (e, k) => (e ? no(e) : ok(`${salt.toString('hex')}:${k.toString('hex')}`))));
}
export function checkPassword(pw, stored) {
  const [salt, key] = stored.split(':').map((h) => Buffer.from(h, 'hex'));
  return new Promise((ok, no) => crypto.scrypt(pw, salt, 32, (e, k) => (e ? no(e) : ok(crypto.timingSafeEqual(k, key)))));
}

export function cookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}
export const cookieOpts = (req, days) => ({ httpOnly: true, sameSite: 'lax', secure: req.secure, path: '/', maxAge: days * 864e5 });

export async function openSession(req, res, teacherId) {
  const token = newToken();
  await run('DELETE FROM sessions WHERE expires_at < ?', new Date().toISOString());
  await run('INSERT INTO sessions VALUES(?,?,?)', sha(token), teacherId, new Date(Date.now() + 14 * 864e5).toISOString());
  res.cookie('teacher', token, cookieOpts(req, 14));
}
export async function currentTeacher(req) {
  const t = cookies(req).teacher;
  if (!t) return null;
  return get(`SELECT t.id, t.username, t.name FROM sessions s JOIN teachers t ON t.id=s.teacher_id
    WHERE s.token_hash=? AND s.expires_at > ?`, sha(t), new Date().toISOString());
}

// 簡易失敗次數限制（單一行程記憶體即可）
const hits = new Map();
export function tooMany(key, max, windowMs) {
  const t = Date.now();
  if (hits.size > 5000) for (const [k, v] of hits) if (v.until < t) hits.delete(k);
  const h = hits.get(key);
  if (!h || h.until < t) { hits.set(key, { n: 1, until: t + windowMs }); return false; }
  return ++h.n > max;
}
export const clearHits = (key) => hits.delete(key);
