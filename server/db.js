import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createClient } from '@libsql/client';

export const DATA_DIR = path.resolve(process.env.DATA_DIR || 'data');

// 預設使用本機 SQLite 檔；設定 TURSO_DATABASE_URL 後改用雲端資料庫（免費主機重啟後資料仍在）。
function connect() {
  const url = process.env.TURSO_DATABASE_URL;
  if (url) return createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN, intMode: 'number' });
  fs.mkdirSync(DATA_DIR, { recursive: true });
  return createClient({ url: 'file:' + path.join(DATA_DIR, 'quiz.db').replace(/\\/g, '/'), intMode: 'number' });
}
export const client = connect();

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS teachers(
    id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL,
    pass_hash TEXT NOT NULL, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS sessions(
    token_hash TEXT PRIMARY KEY, teacher_id INTEGER NOT NULL, expires_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS exams(
    id INTEGER PRIMARY KEY, teacher_id INTEGER NOT NULL, title TEXT NOT NULL,
    question_count INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'draft', code TEXT UNIQUE,
    score_mode TEXT NOT NULL DEFAULT 'equal', show_score INTEGER NOT NULL DEFAULT 1,
    answer_release TEXT NOT NULL DEFAULT 'never', answer_release_at TEXT,
    created_at TEXT NOT NULL, published_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS pdfs(
    id INTEGER PRIMARY KEY, exam_id INTEGER NOT NULL, filename TEXT NOT NULL, blob_id TEXT NOT NULL,
    pages INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'processing',
    progress INTEGER NOT NULL DEFAULT 0, message TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS blobs(id TEXT NOT NULL, seq INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY(id, seq))`,
  `CREATE TABLE IF NOT EXISTS images(id TEXT PRIMARY KEY, exam_id INTEGER NOT NULL, mime TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS questions(
    id INTEGER PRIMARY KEY, exam_id INTEGER NOT NULL, pdf_id INTEGER, source_no INTEGER, source_page INTEGER,
    stem TEXT NOT NULL DEFAULT '', opt_a TEXT NOT NULL DEFAULT '', opt_b TEXT NOT NULL DEFAULT '',
    opt_c TEXT NOT NULL DEFAULT '', opt_d TEXT NOT NULL DEFAULT '',
    answer TEXT CHECK(answer IN ('A','B','C','D')), answer_source TEXT NOT NULL DEFAULT '',
    reviewed INTEGER NOT NULL DEFAULT 0, issues TEXT NOT NULL DEFAULT '[]', note TEXT NOT NULL DEFAULT '',
    selected INTEGER NOT NULL DEFAULT 0, position INTEGER NOT NULL DEFAULT 0, points REAL NOT NULL DEFAULT 0)`,
  `CREATE INDEX IF NOT EXISTS q_exam ON questions(exam_id)`,
  `CREATE TABLE IF NOT EXISTS attempts(
    id TEXT PRIMARY KEY, exam_id INTEGER NOT NULL, token_hash TEXT NOT NULL UNIQUE,
    class_name TEXT NOT NULL, seat_no TEXT NOT NULL, name TEXT NOT NULL,
    current_index INTEGER NOT NULL DEFAULT 0, allow_resume INTEGER NOT NULL DEFAULT 0,
    started_at TEXT NOT NULL, submitted_at TEXT, correct_count INTEGER, score REAL,
    UNIQUE(exam_id, class_name, seat_no))`,
  `CREATE TABLE IF NOT EXISTS answers(
    attempt_id TEXT NOT NULL, question_id INTEGER NOT NULL, choice TEXT CHECK(choice IN ('A','B','C','D')),
    confirmed INTEGER NOT NULL DEFAULT 0, is_correct INTEGER, earned REAL, updated_at TEXT,
    PRIMARY KEY(attempt_id, question_id))`,
];

export async function initDb() {
  if (!process.env.TURSO_DATABASE_URL) await client.execute('PRAGMA journal_mode=WAL');
  await client.batch(SCHEMA, 'write');
  // 伺服器中途重啟時，未完成的匯入無法續跑
  await client.execute(`UPDATE pdfs SET status='error', message='伺服器重新啟動，匯入中斷，請刪除後重新上傳' WHERE status='processing'`);
}

const plain = (rs) => rs.rows.map((r) => Object.fromEntries(rs.columns.map((c, i) => [c, r[i]])));
export const all = async (sql, ...args) => plain(await client.execute({ sql, args }));
export const get = async (sql, ...args) => (await all(sql, ...args))[0];
export const run = (sql, ...args) => client.execute({ sql, args });
export const batch = (stmts) => client.batch(stmts.map(([sql, ...args]) => ({ sql, args })), 'write');
export const now = () => new Date().toISOString();

// 檔案切成 1MB 一塊存入資料庫，避免雲端資料庫單次請求過大
const CHUNK = 1024 * 1024;
export async function putBlob(buf) {
  const id = crypto.randomBytes(16).toString('hex');
  for (let i = 0, s = 0; i < buf.length; i += CHUNK, s++) {
    await run('INSERT INTO blobs(id,seq,data) VALUES(?,?,?)', id, s, new Uint8Array(buf.subarray(i, i + CHUNK)));
  }
  return id;
}
export async function getBlob(id) {
  const parts = [];
  for (let s = 0; ; s++) {
    const r = await get('SELECT data FROM blobs WHERE id=? AND seq=?', id, s);
    if (!r) break;
    parts.push(Buffer.from(r.data));
  }
  return parts.length ? Buffer.concat(parts) : null;
}
