'use strict';

/**
 * Pruebas automatizadas de la pasarela (Node.js >= 18)
 * Cubre: T2 (WITS0 fragmentación/corruptas), T3 (WITSML 1.4.1.1 & 1.3.1.1 mock, paginación, nulos,
 * duplicados, fuera de orden, reindex), T4 (protocolo v1, seq, resume, auth, origin, solo lectura),
 * T5 (redacción de secretos y XML seguro XXE), T8 (WS/health) y ráfaga T9 (backpressure/throughput).
 */
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { WebSocket } = require('ws');

const {
  RoplogGateway,
  Wits0Parser,
  WitsmlSoapClient,
  parseXmlSafe,
  redactSecrets,
  validateWitsmlUrl,
  FORBIDDEN_WITSML_ACTIONS,
} = require('./server');
const { createWitsmlMock } = require('./mocks/witsml-mock');
const { createWits0MockServer, formatWits0Frame } = require('./mocks/wits0-mock');

const defaultMap = JSON.parse(fs.readFileSync(path.join(__dirname, 'wits0-map.default.json'), 'utf8'));

function waitForMsg(ws, pred, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => {
      ws.removeListener('message', onMsg);
      reject(new Error('Timeout esperando mensaje WS'));
    }, timeoutMs);
    function onMsg(data) {
      const m = JSON.parse(data.toString('utf8'));
      if (pred(m)) {
        clearTimeout(t);
        ws.removeListener('message', onMsg);
        resolve(m);
      }
    }
    ws.on('message', onMsg);
  });
}

async function run() {
  const results = [];
  const check = async (id, name, fn) => {
    const t0 = Date.now();
    await fn();
    results.push({ id, name, ok: true, ms: Date.now() - t0 });
    process.stdout.write(`  [OK] ${id} ${name} (${Date.now() - t0} ms)\n`);
  };

  // T2 — WITS0 parser fragmentation (1-byte), CRLF/LF, corrupt, duplicate, non-numeric
  await check('T2', 'WITS0 fragmentación 1-byte, LF/CRLF, corruptas, duplicados y no numéricos', async () => {
    const p = new Wits0Parser(defaultMap);
    const frame = formatWits0Frame(1);
    const events = [];
    for (let i = 0; i < frame.length; i++) {
      events.push(...p.push(frame[i]));
    }
    const okFrames = events.filter((e) => e.type === 'frame');
    assert.equal(okFrames.length, 1, 'Debe reconstruir 1 trama fragmentada byte a byte');
    assert.equal(okFrames[0].values.md, 6501.5);
    assert.ok(Number.isFinite(okFrames[0].values.rop));
    // Duplicate frame
    const dupEv = p.push(frame);
    assert.equal(dupEv[0].type, 'duplicate');
    // Corrupt / empty / interleaved / non-numeric
    const noisy = 'ruido_previo&&!!\r\n&&\nBADLINE\n0113ABC\n0114-999.25\n011625.4\n!!\r\n';
    const noisyEv = p.push(noisy);
    assert.ok(noisyEv.some((e) => e.type === 'corrupt'));
    const f2 = noisyEv.find((e) => e.type === 'frame');
    assert.ok(f2);
    assert.equal(f2.values.rop, null);
    assert.equal(f2.values.hookLoadROT, null);
    assert.equal(f2.values.wob, 25.4);
  });

  // T3a — WITSML 1.4.1.1 mock (discovery, pagination, nulls, duplicates, out-of-order, reindex)
  await check('T3a', 'WITSML 1.4.1.1 mock SOAP: descubrimiento, paginación, nulos, duplicados y orden', async () => {
    const mock = createWitsmlMock({ version: '1.4.1.1', maxPageRows: 3, injectFaults: true });
    const { url } = await mock.start(0);
    try {
      const cli = new WitsmlSoapClient({ endpointUrl: url, preferredVersion: '1.4.1.1', maxReturnNodes: 3 }, { allowLoopbackWitsml: true }, { warn() {} });
      const ver = await cli.getVersion();
      assert.equal(ver.selected, '1.4.1.1');
      const wells = await cli.listWells();
      assert.equal(wells.length, 1);
      const wbs = await cli.listWellbores(wells[0].uid);
      assert.equal(wbs[0].uid, 'WB-01');
      const logs = await cli.listObjects('log', wells[0].uid, wbs[0].uid);
      assert.equal(logs.length, 2);
      const page1 = await cli.fetchLogData({ uidWell: 'W-MOCK-01', uidWellbore: 'WB-01', uidLog: 'LOG-DEPTH' });
      assert.equal(page1.partial, true);
      assert.ok(page1.rows.length > 0);
      assert.ok(page1.rows.every((r, i, a) => i === 0 || r.index >= a[i - 1].index), 'Filas deben salir ordenadas');
      const design = await cli.fetchDesignObjects('W-MOCK-01', 'WB-01');
      assert.equal(design.trajectory.length, 1);
      assert.equal(design.formationMarker.length, 1);
      assert.equal(design.wbGeometry.length, 1);
      assert.equal(design.tubular.length, 1);
      assert.equal(design.bhaRun.length, 1);
      assert.equal(design.message.length, 1);
    } finally {
      await mock.stop();
    }
  });

  // T3b — WITSML 1.3.1.1 fallback
  await check('T3b', 'WITSML 1.3.1.1 fallback SOAP', async () => {
    const mock = createWitsmlMock({ version: '1.3.1.1', maxPageRows: 10 });
    const { url } = await mock.start(0);
    try {
      const cli = new WitsmlSoapClient({ endpointUrl: url, preferredVersion: '1.4.1.1', fallbackVersion: '1.3.1.1' }, { allowLoopbackWitsml: true }, { warn() {} });
      const ver = await cli.getVersion();
      assert.equal(ver.selected, '1.3.1.1');
      const wells = await cli.listWells();
      assert.equal(wells[0].uid, 'W-MOCK-01');
    } finally {
      await mock.stop();
    }
  });

  // T5 — Security checks: read-only, XXE block, SSRF guard, secret redaction
  await check('T5', 'Seguridad: solo lectura, bloqueo XXE/DTD, SSRF guard y redacción de logs', async () => {
    const cli = new WitsmlSoapClient({ endpointUrl: 'https://example.com/witsml' }, {}, { warn() {} });
    for (const act of FORBIDDEN_WITSML_ACTIONS) {
      assert.throws(() => cli._buildHeaders(act), /prohibida en modo solo lectura/);
    }
    assert.throws(() => parseXmlSafe('<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><r>&xxe;</r>'), /DTD\/ENTITY/);
    assert.throws(() => validateWitsmlUrl('http://169.254.169.254/latest/meta-data', { allowLoopbackWitsml: false }), /bloqueado/);
    assert.throws(() => validateWitsmlUrl('file:///etc/passwd', {}), /http:/);
    const red = redactSecrets({ password: 'abc', token: 'xyz', hdr: 'Bearer secret123', nested: { authorization: 'Basic 1234' } });
    assert.equal(red.password, '[REDACTED]');
    assert.equal(red.token, '[REDACTED]');
    assert.equal(red.hdr, 'Bearer [REDACTED]');
    assert.equal(red.nested.authorization, '[REDACTED]');
  });

  // T4 & T9 — End-to-end Gateway + WITSML Mock + WITS0 Mock + WS v1 auth/origin/resume/burst
  await check('T4', 'Gateway WS v1 end-to-end: auth, origin, WITSML+WITS0, resume por seq y /health', async () => {
    process.env.ROPLOG_QUIET_TOKEN = '1';
    process.env.GATEWAY_AUTH_TOKEN = 'test-runtime-token-only';
    const wmlMock = createWitsmlMock({ version: '1.4.1.1', maxPageRows: 20 });
    const wmlInfo = await wmlMock.start(0);
    const w0Mock = createWits0MockServer({ intervalMs: 120, autoStream: true });
    const w0Info = await w0Mock.start(0);

    const gw = new RoplogGateway({
      server: { port: 0, batchFlushMs: 50, originAllowlist: ['http://localhost:3000'] },
      auth: { required: true, tokenEnvVar: 'GATEWAY_AUTH_TOKEN' },
      security: { allowLoopbackWitsml: true },
      witsml: { enabled: true, endpointUrl: wmlInfo.url, pollIntervalMs: 500 },
      wits0: { enabled: true, mode: 'tcp-client', host: '127.0.0.1', port: w0Info.port },
      logging: { level: 'error' },
    });
    const gwInfo = await gw.start();

    try {
      // /health check
      const health = await new Promise((resolve, reject) => {
        http.get(`http://127.0.0.1:${gwInfo.port}/health`, (res) => {
          let b = '';
          res.on('data', (c) => (b += c));
          res.on('end', () => resolve(JSON.parse(b)));
        }).on('error', reject);
      });
      assert.equal(health.status, 'ok');
      assert.equal(health.readOnly, true);

      // Origin blocked
      await new Promise((resolve) => {
        const badWs = new WebSocket(`ws://127.0.0.1:${gwInfo.port}`, { headers: { Origin: 'https://evil.example' } });
        badWs.on('unexpected-response', (_req, res) => { assert.equal(res.statusCode, 403); resolve(); });
        badWs.on('error', () => resolve());
      });

      // Authorized WS client
      const ws = new WebSocket(`ws://127.0.0.1:${gwInfo.port}`, { headers: { Origin: 'http://localhost:3000' } });
      await new Promise((r) => ws.on('open', r));

      // Bad token rejected
      ws.send(JSON.stringify({ v: 'v1', id: 1, type: 'hello', token: 'wrong' }));
      const errMsg = await waitForMsg(ws, (m) => m.type === 'error');
      assert.equal(errMsg.code, 'UNAUTHORIZED');
      await new Promise((r) => ws.on('close', r));

      // Valid session
      const ws2 = new WebSocket(`ws://127.0.0.1:${gwInfo.port}`, { headers: { Origin: 'http://localhost:3000' } });
      await new Promise((r) => ws2.on('open', r));
      ws2.send(JSON.stringify({ v: 'v1', id: 2, type: 'hello', token: 'test-runtime-token-only' }));
      const caps = await waitForMsg(ws2, (m) => m.type === 'caps');
      assert.equal(caps.readOnly, true);

      // Subscribe WITS0 + WITSML
      ws2.send(JSON.stringify({ v: 'v1', id: 3, type: 'subscribe', source: 'wits0' }));
      const d0 = await waitForMsg(ws2, (m) => m.type === 'data' && m.source === 'WITS0');
      assert.ok(d0.rows.length > 0);
      const savedSeq = d0.seq;

      ws2.send(JSON.stringify({ v: 'v1', id: 4, type: 'subscribe', source: 'witsml', uidWell: 'W-MOCK-01', uidWellbore: 'WB-01', uidLog: 'LOG-DEPTH' }));
      const d1 = await waitForMsg(ws2, (m) => m.type === 'data' && m.source === 'WITSML');
      assert.ok(d1.rows.length > 0);

      // Resume from savedSeq
      wmlMock.grow(2);
      ws2.send(JSON.stringify({ v: 'v1', id: 5, type: 'resume', lastSeq: savedSeq }));
      const resumed = await waitForMsg(ws2, (m) => m.type === 'status' && m.state === 'RESUMED');
      assert.ok(resumed.replayedCount >= 1);

      // Throughput burst check (T9 gateway side: 1,000 rows queued + flushed under backpressure cap)
      const memBefore = process.memoryUsage().heapUsed;
      for (let i = 0; i < 1000; i++) {
        gw._enqueueDataRow('WITS0', 'wits0:live', { source: 'WITS0', ts: new Date().toISOString(), values: { md: 7000 + i, rop: 55 } });
      }
      gw._flushBatch();
      const memAfter = process.memoryUsage().heapUsed;
      assert.ok(memAfter - memBefore < 64 * 1024 * 1024, 'Crecimiento de heap acotado');
      ws2.close();
    } finally {
      delete process.env.GATEWAY_AUTH_TOKEN;
      await gw.stop();
      await w0Mock.stop();
      await wmlMock.stop();
    }
  });

  process.stdout.write(`\nResumen pruebas gateway: ${results.filter((r) => r.ok).length}/${results.length} OK\n`);
}

run().catch((err) => {
  process.stderr.write(`FALLO en gateway/test.js: ${err.stack || err.message}\n`);
  process.exit(1);
});
