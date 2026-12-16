'use strict';
const fs = require('node:fs');
const crypto = require('node:crypto');
const {execFileSync} = require('node:child_process');
const source = require('./data/db.json');
const path = __dirname + '/config/mysql.json';
const fields = {
  users: ['username','role','name','openid','companyId'],
  companies: ['name'],
  categories: ['name'],
  addresses: ['userId','schoolName'],
  tickets: ['code','status','category','reporterId','companyId','createdAt']
};
function sql(input) {
  return execFileSync('mysql',[process.env.MYSQL_USER ? '--user='+process.env.MYSQL_USER : '--login-path=workorder','--protocol=socket','--socket=/tmp/mysql.sock','-N','-B'],{input,encoding:'utf8'});
}
async function main() {
  if (!fs.existsSync(path)) {
    if (sql("SELECT SCHEMA_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME='workorder'; SELECT User FROM mysql.user WHERE User='workorder_app';").trim())
      throw new Error('工单库或账号已存在，停止以避免覆盖');
    const password = crypto.randomBytes(32).toString('hex')+'aA1!';
    let schema = 'CREATE DATABASE workorder CHARACTER SET utf8mb4; USE workorder;\n'+
      'CREATE TABLE app_meta (id TINYINT PRIMARY KEY, seq BIGINT UNSIGNED NOT NULL, revision BIGINT UNSIGNED NOT NULL) ENGINE=InnoDB;\n';
    for (const [table,keys] of Object.entries(fields)) {
      const columns = keys.map(k => `\`${k}\` VARCHAR(255) GENERATED ALWAYS AS (payload->>'$.${k}') STORED`);
      const indexes = keys.map(k => `${['username','openid','code'].includes(k)?'UNIQUE ':''}INDEX (\`${k}\`)`);
      schema += `CREATE TABLE ${table} (
        position_id BIGINT UNSIGNED AUTO_INCREMENT UNIQUE,
        id VARCHAR(128) COLLATE utf8mb4_bin PRIMARY KEY,
        payload JSON NOT NULL,
        ${columns.concat(indexes).join(',\n')}
      ) ENGINE=InnoDB COLLATE=utf8mb4_bin;\n`;
    }
    sql(schema);
    sql(`CREATE USER 'workorder_app'@'localhost' IDENTIFIED BY '${password}';
         GRANT SELECT, INSERT, UPDATE, DELETE ON workorder.* TO 'workorder_app'@'localhost';`);
    fs.writeFileSync(path,JSON.stringify({user:'workorder_app',password,database:'workorder',socketPath:'/tmp/mysql.sock'},null,2),{flag:'wx',mode:0o600});
  }
  const store = require('./mysql-store');
  try {
    const mysql = require('mysql2/promise');
    const connection = await mysql.createConnection(require('./config/mysql.json'));
    let initialized;
    try {
      const [rows] = await connection.query('SELECT id FROM app_meta WHERE id=1');
      initialized = rows.length > 0;
    } finally { await connection.end(); }
    if (initialized) {
      await store.readDB();
      console.log('已有工单数据库，连接验证成功，未重复导入。');
      return;
    }
    await store.importDB(source);
    require('node:assert/strict').deepStrictEqual(await store.readDB(),source);
    console.log('迁移完成，逐字段比对一致');
  } finally { await store.close(); }
}
main().catch(e=>{ const code = e.stderr?.toString().match(/ERROR (\d+)/)?.[1] || e.code;
  const reason = {
    1045: 'MySQL 拒绝登录，请检查用户名和密码。',
    2002: '无法连接本机 MySQL，请检查服务和套接字。',
    1142: '当前账号缺少数据库操作权限。',
    ENOENT: '没有找到 mysql 命令或所需文件。',
    ER_ACCESS_DENIED_ERROR: '应用账号无法登录，请检查 config/mysql.json。'
  }[code];
  console.error(reason || code || e.message); process.exitCode=1; });
