// Sobe servidor e Vite juntos, sem dependências extras.
// Uso: npm run dev  → app em http://127.0.0.1:5173
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

const run = (name, cmd, args, color, shell = false) => {
  const child = spawn(cmd, args, { cwd: process.cwd(), shell, stdio: ['ignore', 'pipe', 'pipe'] });
  const log = (chunk, stream) => {
    const text = chunk.toString();
    for (const line of text.split(/\r?\n/)) {
      if (line.trim()) stream.write(`\x1b[${color}m[${name}]\x1b[0m ${line}\n`);
    }
  };
  child.stdout.on('data', (c) => log(c, process.stdout));
  child.stderr.on('data', (c) => log(c, process.stderr));
  child.on('exit', (code) => {
    if (code && code !== 0) {
      console.error(`[${name}] saiu com código ${code}`);
      shutdown(code);
    }
  });
  return child;
};

const children = [];

function shutdown(code = 0) {
  for (const c of children) {
    try {
      c.kill();
    } catch {}
  }
  process.exit(code);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

if (!existsSync('node_modules')) {
  console.error('Instale as dependências primeiro: npm install');
  process.exit(1);
}

// node roda direto (sem shell: o caminho do executável tem espaços no Windows);
// npm precisa de shell para resolver npm.cmd
children.push(run('api', process.execPath, ['--watch', 'server/src/server.ts'], '36'));
children.push(run('web', npm, ['run', 'dev', '-w', 'frontend'], '35', true));

console.log('\n  mesa → http://127.0.0.1:5173   (ou npm run build && npm start para servir em :4000)\n');
