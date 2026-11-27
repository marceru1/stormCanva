// Teste de fumaça do protocolo (sem navegador):
// cria board, conecta dois clientes, aplica ação e verifica broadcast, ack,
// snapshot REST e idempotência (mesmo action.id não duplica).
//
// Uso: com o servidor rodando → npm run smoke
import WebSocket from 'ws';

const BASE = process.env.MESA_URL ?? 'http://127.0.0.1:4000';
const WS_URL = BASE.replace(/^http/, 'ws') + '/ws';

let failures = 0;
const ok = (msg) => console.log(`  \x1b[32m✓\x1b[0m ${msg}`);
const bad = (msg) => {
  failures++;
  console.log(`  \x1b[31m✗\x1b[0m ${msg}`);
};

const api = async (path, init) => {
  const res = await fetch(BASE + path, init);
  return { status: res.status, body: await res.json().catch(() => null) };
};

function client(userId, name) {
  const ws = new WebSocket(WS_URL);
  const inbox = [];
  const waiters = [];

  ws.on('message', (raw) => {
    const msg = JSON.parse(raw.toString());
    inbox.push(msg);
    for (let i = waiters.length - 1; i >= 0; i--) {
      if (waiters[i].match(msg)) {
        waiters[i].resolve(msg);
        waiters.splice(i, 1);
      }
    }
  });

  const open = new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
  });

  const waitFor = (match, timeout = 4000) =>
    new Promise((resolve, reject) => {
      const found = inbox.find(match);
      if (found) return resolve(found);
      const entry = { match, resolve };
      waiters.push(entry);
      setTimeout(() => {
        const i = waiters.indexOf(entry);
        if (i >= 0) waiters.splice(i, 1);
        reject(new Error('timeout esperando mensagem'));
      }, timeout);
    });

  const send = (msg) => ws.send(JSON.stringify(msg));
  return { ws, open, waitFor, send, inbox, userId, name };
}

const run = async () => {
  console.log(`\nmesa smoke · ${BASE}\n`);

  const health = await api('/api/health');
  health.status === 200 && health.body?.ok ? ok('GET /api/health') : bad('health falhou');

  const created = await api('/api/boards', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title: `smoke ${new Date().toISOString()}` }),
  });
  const boardId = created.body?.board?.id;
  boardId ? ok(`POST /api/boards → ${boardId.slice(0, 8)}…`) : bad('criar board falhou');
  if (!boardId) return;

  const a = client('smoke-user-a', 'Ana');
  const b = client('smoke-user-b', 'Beto');
  await Promise.all([a.open, b.open]);
  a.send({ k: 'join', boardId, lastSeq: 0, userId: a.userId, name: a.name });
  b.send({ k: 'join', boardId, lastSeq: 0, userId: b.userId, name: b.name });

  const snapA = await a.waitFor((m) => m.k === 'snapshot');
  await b.waitFor((m) => m.k === 'snapshot');
  ok(`snapshot inicial (seq ${snapA.seq}, ${snapA.elements.length} elementos)`);

  const presence = await a.waitFor((m) => m.k === 'presence' && m.peers.length >= 2);
  ok(`presença vê ${presence.peers.length} pessoas`);

  const element = {
    id: crypto.randomUUID(),
    boardId,
    parentId: null,
    type: 'card',
    section: 'canvas',
    x: 10,
    y: 8,
    w: 26,
    h: null,
    rank: Date.now().toString(36),
    content: { text: 'olá, mesa' },
    version: 1,
  };
  const action = { id: crypto.randomUUID(), boardId, type: 'element.create', payload: { element } };

  const t0 = Date.now();
  a.send({ k: 'act', action });

  const ack = await a.waitFor((m) => m.k === 'ack' && m.id === action.id);
  ok(`ack do autor em ${Date.now() - t0} ms (seq ${ack.seq})`);

  const echo = await b.waitFor((m) => m.k === 'action' && m.action.id === action.id);
  echo.seq === ack.seq
    ? ok(`broadcast chegou no outro cliente (seq ${echo.seq})`)
    : bad(`seq divergente no broadcast (${echo.seq} ≠ ${ack.seq})`);

  // duplicata: mesmo action.id de novo — servidor deve reconhecer e NÃO rebroadcastar
  const before = b.inbox.filter((m) => m.k === 'action').length;
  a.send({ k: 'act', action });
  const ack2 = await a.waitFor((m) => m.k === 'ack' && m.id === action.id && m.seq === ack.seq);
  await new Promise((r) => setTimeout(r, 250));
  const after = b.inbox.filter((m) => m.k === 'action').length;
  ack2.seq === ack.seq ? ok('reenvio do mesmo id recebe o mesmo seq') : bad('reenvio mudou o seq');
  after === before ? ok('duplicata não foi rebroadcastada') : bad(`duplicata foi rebroadcastada (${after - before})`);

  // update de conteúdo
  const upd = {
    id: crypto.randomUUID(),
    boardId,
    type: 'element.update',
    payload: { id: element.id, content: { text: 'texto editado' } },
  };
  b.send({ k: 'act', action: upd });
  await b.waitFor((m) => m.k === 'ack' && m.id === upd.id);
  const updEcho = await a.waitFor((m) => m.k === 'action' && m.action.id === upd.id);
  ok(`update propagou (seq ${updEcho.seq})`);

  // REST reflete o estado
  const graph = await api(`/api/boards/${boardId}`);
  const persisted = graph.body?.elements?.find((e) => e.id === element.id);
  persisted
    ? ok(`snapshot REST contém o cartão (texto "${persisted.content.text}")`)
    : bad('cartão não encontrado no snapshot REST');

  // cursor é efêmero: chega no outro, não entra no log
  a.send({ k: 'cursor', x: 3, y: 4 });
  const cur = await b.waitFor((m) => m.k === 'cursor');
  cur.userId === a.userId ? ok('cursor chegou como efêmero') : bad('cursor com origem errada');

  // reconexão com lastSeq anterior → replay de ações, não snapshot inteiro
  const c = client('smoke-user-c', 'Caio');
  await c.open;
  c.send({ k: 'join', boardId, lastSeq: ack.seq, userId: c.userId, name: c.name });
  const replay = await c.waitFor((m) => m.k === 'actions' || m.k === 'snapshot');
  replay.k === 'actions'
    ? ok(`reconexão recebeu replay de ${replay.actions.length} ação(ões) a partir do seq ${ack.seq}`)
    : bad('reconexão pediu replay mas recebeu snapshot inteiro');

  a.ws.close();
  b.ws.close();
  c.ws.close();

  console.log(failures === 0 ? '\n\x1b[32mtudo certo\x1b[0m\n' : `\n\x1b[31m${failures} falha(s)\x1b[0m\n`);
  process.exit(failures === 0 ? 0 : 1);
};

run().catch((err) => {
  console.error('\n\x1b[31merro no smoke:\x1b[0m', err.message);
  process.exit(1);
});
