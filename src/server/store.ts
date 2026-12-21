// Key-value persistence. Postgres when DATABASE_URL is set (production); JSON file otherwise (local dev only).
import fs from 'fs';
import { Pool } from 'pg';

export interface Store {
  get<T = unknown>(k: string): Promise<T | null>;
  set<T = unknown>(k: string, v: T): Promise<void>;
  list<T = unknown>(pre: string): Promise<T[]>;
}

export async function openStore(): Promise<Store> {
  if (process.env.DATABASE_URL) {
    const pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: process.env.PGSSL === '0' ? false : { rejectUnauthorized: false },
    });

    await pool.query('create table if not exists kv(k text primary key,v jsonb not null)');

    return {
      async get<T = unknown>(k: string): Promise<T | null> {
        const res = await pool.query<{ v: T }>('select v from kv where k=$1', [k]);
        return res.rows[0]?.v ?? null;
      },
      async set<T = unknown>(k: string, v: T): Promise<void> {
        await pool.query(
          'insert into kv(k,v) values($1,$2) on conflict(k) do update set v=$2',
          [k, JSON.stringify(v)]
        );
      },
      async list<T = unknown>(pre: string): Promise<T[]> {
        const res = await pool.query<{ v: T }>('select v from kv where k like $1', [pre + '%']);
        return res.rows.map((r) => r.v);
      },
    };
  }

  const file = process.env.DATA_FILE || './data.json';
  let data: Record<string, unknown> = {};
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
  } catch {
    data = {};
  }

  const flush = (): void => {
    fs.writeFileSync(file + '.tmp', JSON.stringify(data));
    fs.renameSync(file + '.tmp', file);
  };

  return {
    async get<T = unknown>(k: string): Promise<T | null> {
      return (data[k] as T | undefined) ?? null;
    },
    async set<T = unknown>(k: string, v: T): Promise<void> {
      data[k] = JSON.parse(JSON.stringify(v));
      flush();
    },
    async list<T = unknown>(pre: string): Promise<T[]> {
      return Object.keys(data)
        .filter((k) => k.startsWith(pre))
        .map((k) => data[k] as T);
    },
  };
}
