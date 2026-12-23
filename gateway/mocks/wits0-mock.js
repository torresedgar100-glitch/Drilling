'use strict';

/**
 * Emisor TCP Mock WITS Level 0 (ASCII "&&...!!") — DEMO · DATOS SINTÉTICOS.
 * Simula tramas válidas, fragmentación en chunks arbitrarios, ruido, duplicados y tramas corruptas.
 */
const net = require('node:net');

function formatWits0Frame(seqNum, opts = {}) {
  const now = opts.date || new Date();
  const yy = String(now.getUTCFullYear()).slice(-2);
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(now.getUTCDate()).padStart(2, '0');
  const hh = String(now.getUTCHours()).padStart(2, '0');
  const mi = String(now.getUTCMinutes()).padStart(2, '0');
  const ss = String(now.getUTCSeconds()).padStart(2, '0');
  const md = (6500 + seqNum * 1.5).toFixed(1);
  const rop = (58 + Math.sin(seqNum / 5) * 16).toFixed(1);
  const wob = (23 + Math.cos(seqNum / 4) * 3).toFixed(1);
  const rpm = (120 + Math.sin(seqNum / 6) * 10).toFixed(0);
  const tq = (15.2 + Math.sin(seqNum / 3) * 2.4).toFixed(2);
  const spp = (3050 + Math.cos(seqNum / 5) * 160).toFixed(0);
  const gpm = (590 + Math.sin(seqNum / 8) * 18).toFixed(0);
  const ecd = (11.65 + Math.sin(seqNum / 9) * 0.1).toFixed(2);
  const tg = (65 + Math.abs(Math.sin(seqNum / 4)) * 45).toFixed(1);
  const hkld = (224 + Math.sin(seqNum / 7) * 5).toFixed(1);

  return [
    '&&',
    `0105${yy}${mm}${dd}`,
    `0106${hh}${mi}${ss}`,
    `0108${md}`,
    `0110${md}`,
    `0111${(Number(md) * 0.91).toFixed(1)}`,
    `0113${rop}`,
    `0114${hkld}`,
    `0116${wob}`,
    `0118${tq}`,
    `0120${rpm}`,
    `0121${spp}`,
    `0130${gpm}`,
    `013111.20`,
    `0137${ecd}`,
    `0140${tg}`,
    `0199NO_NUM`,
    `0713${(28.5 + seqNum * 0.02).toFixed(2)}`,
    `0715122.4`,
    '!!',
  ].join('\r\n') + '\r\n';
}

function createWits0MockServer(opts = {}) {
  const intervalMs = Number(opts.intervalMs) || 1000;
  let seq = 0;
  const clients = new Set();
  const server = net.createServer((sock) => {
    clients.add(sock);
    sock.on('close', () => clients.delete(sock));
    sock.on('error', () => clients.delete(sock));
  });

  let timer = null;
  return {
    sendRaw(text) {
      for (const s of clients) {
        if (!s.destroyed) s.write(text);
      }
    },
    start(port = 0) {
      return new Promise((resolve) => {
        server.listen(port, '127.0.0.1', () => {
          const addr = server.address();
          if (opts.autoStream !== false) {
            timer = setInterval(() => {
              seq += 1;
              const frame = formatWits0Frame(seq);
              if (seq % 5 === 0) {
                // Inject fragmented frame across 3 chunks + noise
                const p1 = frame.slice(0, 12);
                const p2 = frame.slice(12, 48);
                const p3 = frame.slice(48);
                this.sendRaw(p1);
                setTimeout(() => this.sendRaw(p2), 20);
                setTimeout(() => this.sendRaw(p3), 45);
              } else if (seq % 7 === 0) {
                // Corrupt empty frame followed by valid frame
                this.sendRaw('&&&&!!\r\n' + frame);
              } else {
                this.sendRaw(frame);
              }
            }, intervalMs);
          }
          resolve({ port: addr.port, host: '127.0.0.1' });
        });
      });
    },
    stop() {
      if (timer) { clearInterval(timer); timer = null; }
      for (const s of clients) s.destroy();
      return new Promise((r) => server.close(r));
    },
  };
}

if (require.main === module) {
  const port = Number(process.env.WITS0_MOCK_PORT) || 14001;
  const mock = createWits0MockServer({ intervalMs: 1000 });
  mock.start(port).then((info) => {
    process.stdout.write(`WITS0 Mock TCP escuchando en ${info.host}:${info.port} (DEMO · DATOS SINTÉTICOS)\n`);
    process.on('SIGINT', () => mock.stop().then(() => process.exit(0)));
  });
}

module.exports = { createWits0MockServer, formatWits0Frame };
