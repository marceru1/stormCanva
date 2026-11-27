import { db } from './db.ts';
import type { Action, MnElement } from '../../shared/protocol.ts';

export type BoardRow = { id: string; title: string; seq: number; updatedAt: string };

const mapElement = (r: any): MnElement => ({
  id: r.id,
  boardId: r.board_id,
  parentId: r.parent_id,
  type: r.type,
  section: r.section,
  x: r.x,
  y: r.y,
  w: r.w,
  h: r.h,
  rank: r.rank,
  content: JSON.parse(r.content || '{}'),
  version: r.version,
});

const nextRank = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

export function listBoards(): BoardRow[] {
  return db
    .prepare('select id, title, seq, updated_at as updatedAt from boards order by updated_at desc')
    .all() as unknown as BoardRow[];
}

export function getBoard(id: string): BoardRow | undefined {
  return db
    .prepare('select id, title, seq, updated_at as updatedAt from boards where id = ?')
    .get(id) as unknown as BoardRow | undefined;
}

export function createBoard(title: string): BoardRow {
  const id = crypto.randomUUID();
  db.prepare('insert into boards (id, title) values (?, ?)').run(id, title);
  return getBoard(id)!;
}

export function renameBoard(id: string, title: string): BoardRow | undefined {
  db.prepare("update boards set title = ?, updated_at = datetime('now') where id = ?").run(title, id);
  return getBoard(id);
}

export function snapshot(boardId: string) {
  const board = getBoard(boardId);
  if (!board) return null;
  const elements = (db
    .prepare('select * from elements where board_id = ? and deleted_at is null order by rank')
    .all(boardId) as any[]).map(mapElement);
  return { board, elements, seq: board.seq };
}

export function actionsSince(boardId: string, sinceSeq: number) {
  const rows = db
    .prepare(
      'select seq, action_json, actor from actions_log where board_id = ? and seq > ? order by seq asc limit 2000',
    )
    .all(boardId, sinceSeq) as any[];
  return rows.map((r) => ({ seq: r.seq, actor: r.actor, action: JSON.parse(r.action_json) as Action }));
}

export function minLoggedSeq(boardId: string): number | null {
  const row = db
    .prepare('select min(seq) as s from actions_log where board_id = ?')
    .get(boardId) as any;
  return row?.s ?? null;
}

/**
 * Aplica uma ação e incrementa o seq do board na MESMA transação.
 * Idempotente por action.id.
 */
export function applyAction(boardId: string, a: Action, actor: string): { seq: number; duplicate: boolean } {
  db.exec('begin immediate');
  try {
    const seen = db.prepare('select seq from actions_seen where action_id = ?').get(a.id) as any;
    if (seen) {
      db.exec('rollback');
      return { seq: Number(seen.seq), duplicate: true };
    }

    const row = db
      .prepare("update boards set seq = seq + 1, updated_at = datetime('now') where id = ? returning seq")
      .get(boardId) as any;
    if (!row) throw new Error('board_not_found');
    const seq = Number(row.seq);

    switch (a.type) {
      case 'element.create': {
        const e = a.payload.element;
        db.prepare(
          `insert into elements (id, board_id, parent_id, type, section, x, y, w, h, rank, content, version)
           values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
           on conflict(id) do update set
             deleted_at = null, x = excluded.x, y = excluded.y, w = excluded.w, h = excluded.h,
             content = excluded.content, version = version + 1, updated_at = datetime('now')`,
        ).run(
          e.id,
          boardId,
          e.parentId ?? null,
          e.type,
          e.section ?? 'canvas',
          e.x ?? null,
          e.y ?? null,
          e.w ?? null,
          e.h ?? null,
          e.rank || nextRank(),
          JSON.stringify(e.content ?? {}),
        );
        break;
      }
      case 'element.update': {
        const cur = db
          .prepare('select content from elements where id = ? and board_id = ? and deleted_at is null')
          .get(a.payload.id, boardId) as any;
        if (!cur) throw new Error('element_not_found');
        const content = { ...JSON.parse(cur.content || '{}'), ...a.payload.content };
        db.prepare(
          "update elements set content = ?, version = version + 1, updated_at = datetime('now') where id = ?",
        ).run(JSON.stringify(content), a.payload.id);
        break;
      }
      case 'element.resize': {
        db.prepare(
          `update elements set w = ?, h = ?, version = version + 1, updated_at = datetime('now')
           where id = ? and board_id = ? and deleted_at is null`,
        ).run(Math.round(a.payload.w), Math.round(a.payload.h), a.payload.id, boardId);
        break;
      }
      case 'elements.move': {
        const stmt = db.prepare(
          `update elements set x = ?, y = ?, version = version + 1, updated_at = datetime('now')
           where id = ? and board_id = ? and deleted_at is null`,
        );
        for (const m of a.payload.moves) stmt.run(Math.round(m.x), Math.round(m.y), m.id, boardId);
        break;
      }
      case 'element.delete': {
        db.prepare(
          "update elements set deleted_at = datetime('now') where id = ? and board_id = ?",
        ).run(a.payload.id, boardId);
        break;
      }
    }

    db.prepare(
      'insert into actions_log (board_id, seq, action_id, actor, action_json) values (?, ?, ?, ?, ?)',
    ).run(boardId, seq, a.id, actor, JSON.stringify(a));
    db.prepare('insert into actions_seen (action_id, board_id, seq) values (?, ?, ?)').run(
      a.id,
      boardId,
      seq,
    );

    // retenção: mantém as últimas 1000 ações por board (snapshot cobre o resto)
    db.prepare('delete from actions_log where board_id = ? and seq <= ?').run(boardId, seq - 1000);

    db.exec('commit');
    return { seq, duplicate: false };
  } catch (err) {
    db.exec('rollback');
    throw err;
  }
}

export { nextRank };
export type { MnElement };
