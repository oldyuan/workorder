'use strict';
const mysql = require('mysql2/promise');
const { isDeepStrictEqual } = require('node:util');
const pool = mysql.createPool({
  ...require('./config/mysql.json'), charset: 'utf8mb4', connectionLimit: 6
});
const tables = ['users','companies','categories','addresses','tickets'];
const snapshots = new WeakMap();

async function transaction(fn) {
  const c = await pool.getConnection();
  try {
    await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    await c.beginTransaction();
    const result = await fn(c);
    await c.commit();
    return result;
  } catch (err) {
    await c.rollback();
    throw err;
  } finally {
    c.release();
  }
}

async function load(c, keys) {
  const [[meta]] = await c.query('SELECT seq, revision FROM app_meta WHERE id=1');
  if (!meta) throw new Error('数据库尚未初始化');
  const db = {meta:{seq:meta.seq}};
  for (const key of keys) {
    const [rows] = await c.query('SELECT payload FROM ?? ORDER BY position_id',[key]);
    db[key] = rows.map(row => row.payload);
  }
  snapshots.set(db, {revision:meta.revision, original:structuredClone(db)});
  return db;
}

function readDB(keys = tables) {
  return transaction(c => load(c, keys));
}

async function syncRows(c, key, before, after) {
  const old = new Map(before.map(row => [row.id,row]));
  for (const row of after) {
    if (!old.has(row.id)) {
      await c.query('INSERT INTO ?? (id,payload) VALUES (?,?)',[key,row.id,JSON.stringify(row)]);
    } else if (!isDeepStrictEqual(row,old.get(row.id))) {
      await c.query('UPDATE ?? SET payload=? WHERE id=?',[key,JSON.stringify(row),row.id]);
    }
    old.delete(row.id);
  }
  for (const id of old.keys()) await c.query('DELETE FROM ?? WHERE id=?',[key,id]);
}

async function writeDB(db) {
  const {revision,original} = snapshots.get(db);
  await transaction(async c => {
    const [result] = await c.execute(
      'UPDATE app_meta SET seq=?, revision=revision+1 WHERE id=1 AND revision=?',
      [db.meta.seq,revision]);
    if (!result.affectedRows) throw Object.assign(new Error('数据已更新，请刷新后重试'),{status:409});
    for (const key of tables) {
      if (original[key]) await syncRows(c,key,original[key],db[key]);
    }
  });
}

async function importDB(source) {
  const assert = require('node:assert/strict');
  await transaction(async c => {
    await c.execute('INSERT INTO app_meta (id,seq,revision) VALUES (1,?,0)',[source.meta.seq]);
    for (const key of tables) await syncRows(c,key,[],source[key]);
    assert.deepStrictEqual(await load(c,tables),source);
  });
}
// 首页只查询工单摘要，避免把照片和日志随列表读入内存。
async function recentTickets(userId, before, limit) {
  const scope = userId === null ? '1=1' : 'reporterId = ?';
  const params = userId === null ? [] : [userId];
  const cursor = before ? ' AND (createdAt < ? OR (createdAt = ? AND id < ?))' : '';
  if (before) params.push(before.createdAt, before.createdAt, before.id);
  params.push(limit);
  const [rows] = await pool.query(`
    SELECT id, code, status, category, createdAt,
      payload->>'$.title' AS title, payload->>'$.location' AS location,
      payload->>'$.urgency' AS urgency, payload->>'$.reporterName' AS reporterName,
      payload->'$.companyName' AS companyName,
      payload->>'$.address.schoolName' AS schoolName
    FROM tickets WHERE ${scope}${cursor}
    ORDER BY createdAt DESC, id DESC LIMIT ?`, params);
  return rows;
}

async function recentCounts(userId) {
  const scope = userId === null ? '' : ' WHERE reporterId = ?';
  const [rows] = await pool.execute(
    'SELECT status, COUNT(*) AS n FROM tickets' + scope + ' GROUP BY status', userId === null ? [] : [userId]);
  return rows;
}

module.exports = {readDB,writeDB,recentTickets,recentCounts,importDB,close:()=>pool.end()};
