import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { WebSocketServer, WebSocket } from 'ws';
import type { Action, C2S, Peer, S2C } from '../../shared/protocol.ts';
import {
  actionsSince,
  applyAction,
  createBoard,
  getBoard,
  listBoards,
  minLoggedSeq,
  renameBoard,
  snapshot,
} from './store.ts';

const PORT = Number(process.env.PORT ?? 4000);
const HOST = process.env.HOST ?? '127.0.0.1';
const WEB_DIST = resolve(process.cwd(), 'web/dist');

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.map': 'application/json',
};

const json = (res: http.ServerResponse, code: number, data: unknown) => {
  const body = JSON.stringify(data);
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(body);
};

const readBody = async (req: http.IncomingMessage): Promise<any> => {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
};

async function handleApi(req: http.IncomingMessage, res: http.ServerResponse, url: URL) {
  const path = url.pathname;

  if (req.method === 'GET' && path === '/api/health') {
    return json(res, 200, { ok: true, app: 'mesa', version: '0.1.0' });
  }

  if (path === '/api/boards') {
    if (req.method === 'GET') return json(res, 200, { boards: listBoards() });
    if (req.method === 'POST') {
      const body = await readBody(req).catch(() => ({}));
      const title = String(body?.title ?? 'Novo quadro').slice(0, 120) || 'Novo quadro';
      return json(res, 201, { board: createBoard(title) });
    }
  }

  const one = path.match(/^\/api\/boards\/([0-9a-fA-F-]{36})$/);
  if (one) {
    const id = one[1];
    if (req.method === 'GET') {
      const snap = snapshot(id);
      return snap ? json(res, 200, snap) : json(res, 404, { error: 'board_not_found' });
    }
    if (req.method === 'PATCH') {
      const body = await readBody(req).catch(() => ({}));
      const title = String(body?.title ?? '').slice(0, 120);
      const board = title ? renameBoard(id, title) : getBoard(id);
      return board ? json(res, 200, { board }) : json(res, 404, { error: 'board_not_found' });
    }
  }

  return json(res, 404, { error: 'not_found' });
}

async function serveStatic(req: http.IncomingMessage, res: http.ServerResponse, url: URL) {
  const rel = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
  const filePath = normalize(join(WEB_DIST, rel));
  if (!filePath.startsWith(WEB_DIST)) {
    res.writeHead(403);
    return res.end();
  }
  try {
    const data = await readFile(filePath);
    res.writeHead(200, {
      'content-type': MIME[extname(filePath)] ?? 'application/octet-stream',
      // assets com hash podem cachear; aqui é tudo simples, então no-cache
      'cache-control': extname(filePath) === '.html' ? 'no-cache' : 'public, max-age=3600',
    });
    res.end(data);
  } catch {
    try {
      const html = await readFile(join(WEB_DIST, 'index.html'));
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' });
      res.end(html);
    } catch {
      res.writeHead(503, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Front não compilado. Rode: npm run build');
    }
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
  try {
    if (url.pathname.startsWith('/api/')) await handleApi(req, res, url);
    else await serveStatic(req, res, url);
  } catch (err) {
    console.error('http error', err);
    if (!res.headersSent) json(res, 500, { error: 'internal' });
  }
});

// ---------------- WebSocket ----------------

const wss = new WebSocketServer({ noServer: true });

type Conn = { userId: string; name: string; boardId: string | null };
const conns = new Map<WebSocket, Conn>();
const rooms = new Map<string, Set<WebSocket>>();

const PALETTE = ['#f4511c', '#2b5f9e', '#1f7a52', '#8a5a00', '#7b3fa0', '#0f7b8a'];
const colorFor = (userId: string) =>
  PALETTE[[...userId].reduce((acc, ch) => acc + ch.charCodeAt(0), 0) % PALETTE.length];

const send = (ws: WebSocket, msg: S2C) => {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
};

const roomOf = (boardId: string) => {
  let room = rooms.get(boardId);
  if (!room) rooms.set(boardId, (room = new Set()));
  return room;
};

const broadcast = (boardId: string, msg: S2C, except?: WebSocket) => {
  const payload = JSON.stringify(msg);
  for (const ws of rooms.get(boardId) ?? []) {
    if (ws !== except && ws.readyState === WebSocket.OPEN) ws.send(payload);
  }
};

const peersOf = (boardId: string): Peer[] => {
  const seen = new Map<string, Peer>();
  for (const ws of rooms.get(boardId) ?? []) {
    const c = conns.get(ws);
    if (c) seen.set(c.userId, { userId: c.userId, name: c.name, color: colorFor(c.userId) });
  }
  return [...seen.values()];
};

server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (url.pathname !== '/ws') {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
});

wss.on('connection', (ws) => {
  conns.set(ws, { userId: 'anon', name: 'Anônimo', boardId: null });
  (ws as any).isAlive = true;
  ws.on('pong', () => ((ws as any).isAlive = true));

  ws.on('message', (raw) => {
    let msg: C2S;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return send(ws, { k: 'nack', id: 'parse', reason: 'invalid_json' });
    }
    const conn = conns.get(ws);
    if (!conn) return;

    if (msg.k === 'join') {
      const board = getBoard(msg.boardId);
      if (!board) return send(ws, { k: 'nack', id: 'join', reason: 'board_not_found' });

      conn.userId = String(msg.userId || crypto.randomUUID()).slice(0, 64);
      conn.name = String(msg.name || 'Anônimo').slice(0, 40);
      conn.boardId = msg.boardId;

      roomOf(msg.boardId).add(ws);
      send(ws, { k: 'hello', userId: conn.userId });

      const minSeq = minLoggedSeq(msg.boardId);
      const canReplay =
        msg.lastSeq > 0 && minSeq !== null && msg.lastSeq >= minSeq - 1 && board.seq > msg.lastSeq;

      if (canReplay) {
        const missing = actionsSince(msg.boardId, msg.lastSeq);
        send(ws, { k: 'actions', seq: board.seq, actions: missing });
      } else if (msg.lastSeq > 0 && board.seq === msg.lastSeq) {
        // já está em dia; nada a enviar
      } else {
        const snap = snapshot(msg.boardId)!;
        send(ws, {
          k: 'snapshot',
          seq: snap.seq,
          title: snap.board.title,
          elements: snap.elements,
        });
      }

      broadcast(msg.boardId, { k: 'presence', peers: peersOf(msg.boardId) });
      return;
    }

    if (msg.k === 'act') {
      if (!conn.boardId || msg.action?.boardId !== conn.boardId) {
        return send(ws, { k: 'nack', id: msg.action?.id ?? '?', reason: 'wrong_board' });
      }
      try {
        const { seq, duplicate } = applyAction(conn.boardId, msg.action as Action, conn.userId);
        if (!duplicate) {
          broadcast(conn.boardId, {
            k: 'action',
            seq,
            action: msg.action as Action,
            actor: conn.userId,
          });
        }
        send(ws, { k: 'ack', id: msg.action.id, seq });
      } catch (err) {
        send(ws, {
          k: 'nack',
          id: msg.action.id,
          reason: err instanceof Error ? err.message : 'apply_failed',
        });
      }
      return;
    }

    if (msg.k === 'cursor' && conn.boardId) {
      broadcast(
        conn.boardId,
        { k: 'cursor', userId: conn.userId, name: conn.name, x: msg.x, y: msg.y },
        ws,
      );
      return;
    }

    if (msg.k === 'ping') send(ws, { k: 'pong' });
  });

  ws.on('close', () => {
    const conn = conns.get(ws);
    conns.delete(ws);
    if (conn?.boardId) {
      rooms.get(conn.boardId)?.delete(ws);
      if (rooms.get(conn.boardId)?.size === 0) rooms.delete(conn.boardId);
      broadcast(conn.boardId, { k: 'presence', peers: peersOf(conn.boardId) });
    }
  });

  ws.on('error', () => ws.close());
});

const heartbeat = setInterval(() => {
  for (const ws of conns.keys()) {
    if ((ws as any).isAlive === false) {
      ws.terminate();
      continue;
    }
    (ws as any).isAlive = false;
    try {
      ws.ping();
    } catch {}
  }
}, 30_000);
wss.on('close', () => clearInterval(heartbeat));

server.listen(PORT, HOST, () => {
  console.log(`mesa em http://${HOST}:${PORT}  (dados em ./data/mesa.db)`);
});
