// Banco: SQLite embutido no Node (node:sqlite) — sem dependência nativa, sem servidor.
// Um arquivo .db em ./data. Backup = copiar o arquivo (com o WAL parado) ou usar .backup.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

export const DATA_DIR = process.env.MESA_DATA ?? resolve(process.cwd(), 'data');
export const DB_PATH = process.env.MESA_DB ?? resolve(DATA_DIR, 'mesa.db');
export const FILES_DIR = resolve(DATA_DIR, 'files');

mkdirSync(DATA_DIR, { recursive: true });
mkdirSync(FILES_DIR, { recursive: true });
mkdirSync(dirname(DB_PATH), { recursive: true });

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = ON');
db.exec('PRAGMA busy_timeout = 3000');

db.exec(`
create table if not exists boards (
  id         text primary key,
  title      text not null,
  seq        integer not null default 0,
  created_at text not null default (datetime('now')),
  updated_at text not null default (datetime('now'))
);

create table if not exists elements (
  id         text primary key,
  board_id   text not null references boards(id) on delete cascade,
  parent_id  text references elements(id) on delete cascade,
  type       text not null,
  section    text not null default 'canvas',
  x          integer,
  y          integer,
  w          integer,
  h          integer,
  rank       text not null,
  content    text not null default '{}',
  version    integer not null default 1,
  created_at text not null default (datetime('now')),
  updated_at text not null default (datetime('now')),
  deleted_at text
);
create index if not exists elements_board on elements(board_id, section);
create index if not exists elements_parent on elements(parent_id);

-- log de ações por board: permite reconectar com "o que faltou" em vez de snapshot inteiro
create table if not exists actions_log (
  board_id    text not null references boards(id) on delete cascade,
  seq         integer not null,
  action_id   text not null,
  actor       text not null,
  action_json text not null,
  created_at  text not null default (datetime('now')),
  primary key (board_id, seq)
);
create index if not exists actions_log_action on actions_log(action_id);

-- idempotência: um action.id só é aplicado uma vez
create table if not exists actions_seen (
  action_id text primary key,
  board_id  text not null,
  seq       integer not null
);
`);
