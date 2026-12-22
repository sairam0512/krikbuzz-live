const fs = require('fs');
const path = require('path');
const { getSchemaStatements } = require('./schema');

/**
 * Translates PostgreSQL-style $1, $2 placeholders to SQLite ? placeholders,
 * properly handling repeated or out-of-order parameter indices.
 */
function translateToSqlite(sql, params = []) {
  const bound = [];
  const translated = sql.replace(/\$(\d+)/g, (_, idxStr) => {
    const idx = Number.parseInt(idxStr, 10) - 1;
    let val = params[idx];
    if (typeof val === 'boolean') val = val ? 1 : 0;
    if (val === undefined) val = null;
    bound.push(val);
    return '?';
  });
  return { sql: translated, params: bound };
}

class Database {
  constructor({ databaseUrl = '', sqlitePath = ':memory:' } = {}) {
    this.databaseUrl = databaseUrl;
    this.sqlitePath = sqlitePath;
    this.dialect = databaseUrl ? 'postgres' : 'sqlite';
    this.pool = null;
    this.sqlite = null;
  }

  async init() {
    if (this.dialect === 'postgres') {
      const { Pool } = require('pg');
      const useSsl =
        this.databaseUrl.includes('render.com') ||
        this.databaseUrl.includes('neon.tech') ||
        this.databaseUrl.includes('supabase.co') ||
        process.env.PGSSLMODE === 'require';
      this.pool = new Pool({
        connectionString: this.databaseUrl,
        ssl: useSsl ? { rejectUnauthorized: false } : undefined,
        max: 20,
      });
      await this.pool.query('SELECT 1');
    } else {
      const { DatabaseSync } = require('node:sqlite');
      if (this.sqlitePath !== ':memory:') {
        fs.mkdirSync(path.dirname(this.sqlitePath), { recursive: true });
      }
      this.sqlite = new DatabaseSync(this.sqlitePath);
      this.sqlite.exec('PRAGMA journal_mode = WAL;');
      this.sqlite.exec('PRAGMA synchronous = NORMAL;');
      this.sqlite.exec('PRAGMA busy_timeout = 5000;');
    }

    const statements = getSchemaStatements(this.dialect);
    for (const stmt of statements) {
      await this.exec(stmt);
    }
  }

  async exec(sql) {
    if (this.dialect === 'postgres') {
      await this.pool.query(sql);
    } else {
      this.sqlite.exec(sql);
    }
  }

  async query(sql, params = []) {
    if (this.dialect === 'postgres') {
      const res = await this.pool.query(sql, params);
      return res.rows;
    }
    const { sql: q, params: bound } = translateToSqlite(sql, params);
    const stmt = this.sqlite.prepare(q);
    if (/^\s*(SELECT|WITH)\b/i.test(q) || /\bRETURNING\b/i.test(q)) {
      return stmt.all(...bound);
    }
    stmt.run(...bound);
    return [];
  }

  async get(sql, params = []) {
    const rows = await this.query(sql, params);
    return rows[0] || null;
  }

  async run(sql, params = []) {
    if (this.dialect === 'postgres') {
      const res = await this.pool.query(sql, params);
      return { rowCount: res.rowCount, rows: res.rows };
    }
    const { sql: q, params: bound } = translateToSqlite(sql, params);
    const stmt = this.sqlite.prepare(q);
    if (/\bRETURNING\b/i.test(q)) {
      const rows = stmt.all(...bound);
      return { rowCount: rows.length, rows };
    }
    const info = stmt.run(...bound);
    return { rowCount: Number(info.changes || 0), lastInsertRowid: Number(info.lastInsertRowid || 0), rows: [] };
  }

  async close() {
    if (this.pool) {
      await this.pool.end();
      this.pool = null;
    }
    if (this.sqlite) {
      this.sqlite.close();
      this.sqlite = null;
    }
  }
}

module.exports = { Database, translateToSqlite };
