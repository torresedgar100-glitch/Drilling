'use strict';

/**
 * Drilling ROPlog C.A. — Pasarela de Datos en Tiempo Real (v1)
 * Arquitectura: Node.js >= 18 · Solo lectura por defecto
 *   - WITSML 1.4.1.1 / 1.3.1.1 SOAP Store API (polling incremental)
 *   - WITS Level 0 ASCII ("&&...!!") por TCP cliente / servidor / Serial (opcional)
 *   - Servidor WebSocket / WSS con protocolo JSON versionado (v1)
 */

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const https = require('node:https');
const net = require('node:net');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const { WebSocketServer } = require('ws');

// Dependencia opcional fast-xml-parser; fallback interno seguro sin XXE/DTD si no está instalada
let FastXmlParserClass = null;
try {
  ({ XMLParser: FastXmlParserClass } = require('fast-xml-parser'));
} catch (_) {
  FastXmlParserClass = null;
}

const PROTOCOL_VERSION = 'v1';
const ALLOWED_WITSML_ACTIONS = Object.freeze(new Set([
  'WMLS_GetVersion',
  'WMLS_GetCap',
  'WMLS_GetFromStore',
  'WMLS_GetBaseMsg',
]));
const FORBIDDEN_WITSML_ACTIONS = Object.freeze(new Set([
  'WMLS_AddToStore',
  'WMLS_UpdateInStore',
  'WMLS_DeleteFromStore',
]));

const DEFAULT_CONFIG = Object.freeze({
  protocolVersion: 'v1',
  readOnly: true,
  allowWriteOperations: false,
  server: {
    host: '127.0.0.1',
    port: 8089,
    healthPort: 8090,
    tls: { enabled: false, certPath: '', keyPath: '', caPath: '', requireClientCert: false },
    originAllowlist: ['http://localhost:3000', 'http://127.0.0.1:3000', 'https://localhost:3000', 'null'],
    maxConnections: 16,
    maxMessageBytes: 131072,
    maxRequestsPerSec: 40,
    heartbeatMs: 10000,
    batchFlushMs: 250,
    batchMaxRows: 500,
    ringBufferSize: 10000,
    backpressureQueueLimit: 4000,
  },
  auth: {
    required: true,
    tokenEnvVar: 'GATEWAY_AUTH_TOKEN',
    tokenTtlSec: 3600,
    allowEphemeralToken: true,
  },
  security: {
    allowLoopbackWitsml: false,
    witsmlHostAllowlist: [],
    redactLogKeys: ['password', 'token', 'authorization', 'cookie', 'secret'],
  },
  witsml: {
    enabled: false,
    endpointUrl: '',
    soapVersion: '1.1',
    preferredVersion: '1.4.1.1',
    fallbackVersion: '1.3.1.1',
    authType: 'basic',
    usernameEnvVar: 'WITSML_USERNAME',
    passwordEnvVar: 'WITSML_PASSWORD',
    bearerTokenEnvVar: 'WITSML_BEARER_TOKEN',
    timeoutMs: 15000,
    pollIntervalMs: 2000,
    maxReturnNodes: 500,
    maxRetries: 6,
    backoffBaseMs: 500,
    backoffMaxMs: 30000,
    rejectUnauthorized: true,
    mnemonicMapFile: './witsml-mnemonics.default.json',
  },
  wits0: {
    enabled: false,
    mode: 'tcp-client',
    host: '127.0.0.1',
    port: 14001,
    serialPath: '/dev/ttyUSB0',
    baudRate: 9600,
    dataBits: 8,
    parity: 'none',
    stopBits: 1,
    reconnectBaseMs: 500,
    reconnectMaxMs: 30000,
    mapFile: './wits0-map.default.json',
    sourceTimezoneOffsetMin: 0,
  },
  logging: { level: 'info', format: 'json' },
});

function deepMerge(base, override) {
  if (!override || typeof override !== 'object') return { ...base };
  const out = { ...base };
  for (const key of Object.keys(override)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    const bv = base[key];
    const ov = override[key];
    if (bv && ov && typeof bv === 'object' && typeof ov === 'object' && !Array.isArray(bv) && !Array.isArray(ov)) {
      out[key] = deepMerge(bv, ov);
    } else if (ov !== undefined) {
      out[key] = ov;
    }
  }
  return out;
}

function redactSecrets(obj, redactKeys = ['password', 'token', 'authorization', 'cookie', 'secret']) {
  const lower = new Set(redactKeys.map((k) => String(k).toLowerCase()));
  const seen = new WeakSet();
  function walk(val) {
    if (val === null || val === undefined) return val;
    if (typeof val === 'string') {
      return val
        .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
        .replace(/Basic\s+[A-Za-z0-9+/=]+/gi, 'Basic [REDACTED]');
    }
    if (typeof val !== 'object') return val;
    if (seen.has(val)) return '[Circular]';
    seen.add(val);
    if (Array.isArray(val)) return val.map(walk);
    const out = {};
    for (const k of Object.keys(val)) {
      if (lower.has(k.toLowerCase())) out[k] = '[REDACTED]';
      else out[k] = walk(val[k]);
    }
    return out;
  }
  return walk(obj);
}

function createLogger(cfg) {
  const levels = { debug: 10, info: 20, warn: 30, error: 40 };
  const minLv = levels[cfg.logging?.level || 'info'] || 20;
  const redactKeys = cfg.security?.redactLogKeys || DEFAULT_CONFIG.security.redactLogKeys;
  const emit = (level, msg, meta = {}) => {
    if ((levels[level] || 20) < minLv) return;
    const entry = {
      ts: new Date().toISOString(),
      level,
      msg: String(msg),
      ...redactSecrets(meta, redactKeys),
    };
    process.stdout.write(JSON.stringify(entry) + '\n');
  };
  return {
    debug: (m, d) => emit('debug', m, d),
    info: (m, d) => emit('info', m, d),
    warn: (m, d) => emit('warn', m, d),
    error: (m, d) => emit('error', m, d),
  };
}

function safeEqualStr(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const ba = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function escapeXml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function decodeXmlEntities(str) {
  return String(str ?? '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#([0-9]+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&amp;/g, '&');
}

function stripXmlNamespace(name) {
  const s = String(name || '');
  const idx = s.indexOf(':');
  return idx >= 0 ? s.slice(idx + 1) : s;
}

/**
 * Parser XML seguro (bloquea DTD/XXE/expansión de entidades).
 * Usa fast-xml-parser cuando está disponible; de lo contrario emplea parser ligero integrado.
 */
function parseXmlSafe(xmlInput) {
  const raw = String(xmlInput || '');
  if (raw.length > 25 * 1024 * 1024) {
    throw new Error('XML excede el límite máximo seguro (25 MB).');
  }
  if (/<!DOCTYPE|<!ENTITY/i.test(raw)) {
    throw new Error('Declaraciones DTD/ENTITY bloqueadas por política de seguridad XML.');
  }

  if (FastXmlParserClass) {
    const parser = new FastXmlParserClass({
      ignoreAttributes: false,
      attributeNamePrefix: '@_',
      removeNSPrefix: true,
      parseTagValue: false,
      parseAttributeValue: false,
      trimValues: true,
      processEntities: true,
      htmlEntities: false,
      allowBooleanAttributes: true,
    });
    return parser.parse(raw);
  }

  // Fallback interno sin dependencias externas (maneja namespaces, atributos, CDATA y nodos repetidos)
  const cleaned = raw
    .replace(/<\?xml[\s\S]*?\?>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '');

  const root = {};
  const stack = [{ node: root, tag: '__root__' }];
  const tokenRe = /<!\[CDATA\[([\s\S]*?)\]\]>|<\/([A-Za-z_][\w.:-]*)\s*>|<([A-Za-z_][\w.:-]*)((?:\s+[A-Za-z_][\w.:-]*\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  const attrRe = /([A-Za-z_][\w.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

  const appendChild = (parent, key, value) => {
    if (Object.prototype.hasOwnProperty.call(parent, key)) {
      if (Array.isArray(parent[key])) parent[key].push(value);
      else parent[key] = [parent[key], value];
    } else {
      parent[key] = value;
    }
  };

  let match;
  while ((match = tokenRe.exec(cleaned)) !== null) {
    const [, cdata, closeTag, openTag, attrStr, selfClose, text] = match;
    const top = stack[stack.length - 1];
    if (cdata !== undefined) {
      top.text = (top.text || '') + cdata;
    } else if (closeTag !== undefined) {
      const local = stripXmlNamespace(closeTag);
      const popped = stack.pop();
      if (!popped || stack.length === 0) break;
      const parent = stack[stack.length - 1];
      const hasKeys = Object.keys(popped.node).length > 0;
      const textVal = (popped.text || '').trim();
      let finalVal;
      if (!hasKeys) finalVal = textVal;
      else {
        finalVal = popped.node;
        if (textVal) finalVal['#text'] = textVal;
      }
      appendChild(parent.node, popped.tag || local, finalVal);
    } else if (openTag !== undefined) {
      const local = stripXmlNamespace(openTag);
      const node = {};
      if (attrStr) {
        let am;
        attrRe.lastIndex = 0;
        while ((am = attrRe.exec(attrStr)) !== null) {
          const aName = stripXmlNamespace(am[1]);
          node[`@_${aName}`] = decodeXmlEntities(am[2] ?? am[3] ?? '');
        }
      }
      if (selfClose === '/') {
        const hasKeys = Object.keys(node).length > 0;
        appendChild(top.node, local, hasKeys ? node : '');
      } else {
        stack.push({ node, tag: local, text: '' });
      }
    } else if (text !== undefined && text.trim()) {
      top.text = (top.text || '') + decodeXmlEntities(text);
    }
  }
  return root;
}

function asArray(v) {
  if (v === undefined || v === null) return [];
  return Array.isArray(v) ? v : [v];
}

function extractText(v) {
  if (v === undefined || v === null) return '';
  if (typeof v === 'object') return String(v['#text'] ?? '');
  return String(v);
}

function extractUnit(v) {
  if (v && typeof v === 'object' && v['@_uom']) return String(v['@_uom']);
  return '';
}

function isPrivateOrLoopbackHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h === '127.0.0.1' || h === '::1' || h.endsWith('.local')) return true;
  if (/^10\./.test(h)) return true;
  if (/^169\.254\./.test(h)) return true;
  if (/^192\.168\./.test(h)) return true;
  const m172 = /^172\.(\d+)\./.exec(h);
  if (m172) {
    const oct = Number(m172[1]);
    if (oct >= 16 && oct <= 31) return true;
  }
  return false;
}

function validateWitsmlUrl(rawUrl, securityCfg) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch (_) {
    throw new Error('URL WITSML inválida.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Solo se permiten esquemas http: o https: para WITSML.');
  }
  const allowlist = Array.isArray(securityCfg?.witsmlHostAllowlist) ? securityCfg.witsmlHostAllowlist.map((h) => String(h).toLowerCase()) : [];
  const host = parsed.hostname.toLowerCase();
  if (allowlist.length > 0 && !allowlist.includes(host)) {
    throw new Error(`Host WITSML no está en la lista permitida: ${host}`);
  }
  if (!securityCfg?.allowLoopbackWitsml && isPrivateOrLoopbackHost(host)) {
    // Allow explicit allowlisted private rig hosts, block unapproved loopback/metadata
    if (!allowlist.includes(host)) {
      throw new Error(`Host WITSML loopback/privado bloqueado (${host}); agregue a witsmlHostAllowlist o active allowLoopbackWitsml solo para pruebas.`);
    }
  }
  return parsed;
}

function loadJsonFileSafe(filePath, fallbackObj = null) {
  if (!filePath) return fallbackObj;
  try {
    const baseDir = path.resolve(__dirname);
    const resolved = path.resolve(baseDir, filePath);
    if (!resolved.startsWith(baseDir + path.sep) && resolved !== baseDir) {
      throw new Error('Ruta de archivo de mapa fuera del directorio gateway/.');
    }
    if (!fs.existsSync(resolved)) return fallbackObj;
    const raw = fs.readFileSync(resolved, 'utf8');
    return JSON.parse(raw);
  } catch (_) {
    return fallbackObj;
  }
}

/**
 * Parser robusto de tramas WITS Level 0 (ASCII "&& ... !!").
 * Tolera fragmentación por bytes/chunks, CRLF/LF, ruido intercalado, líneas corruptas y no numéricas.
 */
class Wits0Parser {
  constructor(mapDef = null, opts = {}) {
    this.itemsMap = (mapDef && mapDef.items) || {};
    this.tzOffsetMin = Number(opts.sourceTimezoneOffsetMin) || 0;
    this.maxFrameBytes = Number(opts.maxFrameBytes) || 65536;
    this.buffer = '';
    this.inFrame = false;
    this.lastFingerprint = '';
    this.stats = {
      framesOk: 0,
      framesCorrupt: 0,
      framesDuplicate: 0,
      linesParsed: 0,
      linesInvalid: 0,
      unmappedItems: new Set(),
      bytesReceived: 0,
    };
  }

  setMap(mapDef) {
    this.itemsMap = (mapDef && mapDef.items) || {};
  }

  push(chunk) {
    const text = Buffer.isBuffer(chunk) ? chunk.toString('ascii') : String(chunk ?? '');
    this.stats.bytesReceived += text.length;
    this.buffer += text;
    if (this.buffer.length > this.maxFrameBytes * 4) {
      this.buffer = this.buffer.slice(-this.maxFrameBytes);
      this.stats.framesCorrupt += 1;
    }
    const results = [];

    while (this.buffer.length > 0) {
      const startIdx = this.buffer.indexOf('&&');
      if (startIdx === -1) {
        // Keep trailing '&' in case '&&' splits across chunk boundary
        this.buffer = this.buffer.endsWith('&') ? '&' : '';
        break;
      }
      if (startIdx > 0) {
        this.buffer = this.buffer.slice(startIdx);
      }
      // Look for frame terminator '!!' after '&&'
      const endIdx = this.buffer.indexOf('!!', 2);
      if (endIdx === -1) {
        // Handle embedded restart '&&' before '!!' (truncated/corrupt prior frame)
        const nextStart = this.buffer.indexOf('&&', 2);
        if (nextStart !== -1) {
          this.stats.framesCorrupt += 1;
          results.push({ type: 'corrupt', reason: 'Trama WITS0 truncada sin terminador !!', rawLength: nextStart });
          this.buffer = this.buffer.slice(nextStart);
          continue;
        }
        break;
      }

      const rawFrame = this.buffer.slice(2, endIdx);
      this.buffer = this.buffer.slice(endIdx + 2);

      // Ignore empty frame
      const trimmed = rawFrame.trim();
      if (!trimmed) {
        this.stats.framesCorrupt += 1;
        results.push({ type: 'corrupt', reason: 'Trama WITS0 vacía' });
        continue;
      }

      // If another '&&' appears inside, discard damaged prefix and parse tail
      const innerStart = rawFrame.lastIndexOf('&&');
      const frameBody = innerStart >= 0 ? rawFrame.slice(innerStart + 2) : rawFrame;
      if (innerStart >= 0) {
        this.stats.framesCorrupt += 1;
        results.push({ type: 'corrupt', reason: 'Trama WITS0 con cabecera && intercalada' });
      }

      const parsed = this._parseFrame(frameBody);
      if (parsed) results.push(parsed);
    }

    return results;
  }

  _parseFrame(frameBody) {
    const lines = frameBody.split(/\r?\n|\r/);
    const values = {};
    const units = {};
    const rawItems = {};
    const qcIssues = [];
    let recordType = null;
    let dateStr = null;
    let timeStr = null;
    let validCount = 0;

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;
      // WITS0 standard: 2-digit record + 2-digit item + value
      const m = /^(\d{2})(\d{2})(.*)$/.exec(line);
      if (!m) {
        this.stats.linesInvalid += 1;
        qcIssues.push(`bad_line:${line.slice(0, 12)}`);
        continue;
      }
      const code = m[1] + m[2];
      const rec = m[1];
      const item = m[2];
      const valStr = m[3].trim();
      if (!recordType) recordType = rec;
      rawItems[code] = valStr;

      if (item === '05') dateStr = valStr; // YYMMDD or YYYYMMDD
      if (item === '06') timeStr = valStr; // HHMMSS

      const def = this.itemsMap[code];
      if (!def) {
        this.stats.unmappedItems.add(code);
        this.stats.linesParsed += 1;
        continue;
      }

      if (valStr === '' || valStr === '-9999' || valStr === '-999.25' || /^nan$/i.test(valStr) || /^null$/i.test(valStr)) {
        values[def.field || def.traceKey] = null;
        qcIssues.push(`missing:${code}`);
        this.stats.linesParsed += 1;
        continue;
      }

      const num = Number(valStr.replace(',', '.'));
      if (!Number.isFinite(num)) {
        values[def.field || def.traceKey] = null;
        this.stats.linesInvalid += 1;
        qcIssues.push(`non_numeric:${code}`);
        continue;
      }

      const factor = Number.isFinite(Number(def.factor)) ? Number(def.factor) : 1;
      const offset = Number.isFinite(Number(def.offset)) ? Number(def.offset) : 0;
      const scaled = num * factor + offset;

      if (Number.isFinite(Number(def.min)) && scaled < Number(def.min)) {
        qcIssues.push(`below_min:${code}`);
      } else if (Number.isFinite(Number(def.max)) && scaled > Number(def.max)) {
        qcIssues.push(`above_max:${code}`);
      }

      values[def.field || def.traceKey] = Number(scaled.toFixed(4));
      units[def.field || def.traceKey] = def.unit || '';
      validCount += 1;
      this.stats.linesParsed += 1;
    }

    if (validCount === 0 && Object.keys(rawItems).length === 0) {
      this.stats.framesCorrupt += 1;
      return { type: 'corrupt', reason: 'Trama WITS0 sin líneas RRII válidas' };
    }

    let tsIso = new Date().toISOString();
    if (dateStr && timeStr && /^\d{6,8}$/.test(dateStr) && /^\d{6}$/.test(timeStr)) {
      const y = dateStr.length === 8 ? Number(dateStr.slice(0, 4)) : 2000 + Number(dateStr.slice(0, 2));
      const mo = Number(dateStr.slice(dateStr.length - 4, dateStr.length - 2)) - 1;
      const da = Number(dateStr.slice(dateStr.length - 2));
      const hh = Number(timeStr.slice(0, 2));
      const mi = Number(timeStr.slice(2, 4));
      const ss = Number(timeStr.slice(4, 6));
      const epoch = Date.UTC(y, mo, da, hh, mi, ss) - this.tzOffsetMin * 60000;
      if (Number.isFinite(epoch)) tsIso = new Date(epoch).toISOString();
    }

    const fp = `${recordType || ''}|${dateStr || ''}|${timeStr || ''}|${JSON.stringify(values)}`;
    if (fp === this.lastFingerprint) {
      this.stats.framesDuplicate += 1;
      return { type: 'duplicate', recordType, ts: tsIso };
    }
    this.lastFingerprint = fp;
    this.stats.framesOk += 1;

    return {
      type: 'frame',
      recordType: recordType || '01',
      ts: tsIso,
      values,
      units,
      rawCount: Object.keys(rawItems).length,
      qcIssues,
      unmappedCount: this.stats.unmappedItems.size,
    };
  }
}

/**
 * Cliente WITSML SOAP 1.1/1.2 (SOLO LECTURA)
 * Soporta WMLS_GetVersion, WMLS_GetCap, WMLS_GetFromStore, WMLS_GetBaseMsg.
 * Bloquea explícitamente cualquier llamada de escritura.
 */
class WitsmlSoapClient {
  constructor(cfg, securityCfg, logger) {
    this.cfg = cfg || {};
    this.securityCfg = securityCfg || {};
    this.logger = logger;
    this.activeVersion = cfg?.preferredVersion || '1.4.1.1';
    this.serverCaps = null;
    this.lastError = null;
  }

  _buildHeaders(action) {
    if (FORBIDDEN_WITSML_ACTIONS.has(action)) {
      throw new Error(`Operación WITSML de escritura prohibida en modo solo lectura: ${action}`);
    }
    if (!ALLOWED_WITSML_ACTIONS.has(action)) {
      throw new Error(`Acción WITSML no permitida: ${action}`);
    }
    const headers = {
      'Content-Type': this.cfg.soapVersion === '1.2'
        ? `application/soap+xml; charset=utf-8; action="http://www.witsml.org/action/120/Store.${action}"`
        : 'text/xml; charset=utf-8',
      SOAPAction: `http://www.witsml.org/action/120/Store.${action}`,
    };
    const authType = String(this.cfg.authType || 'basic').toLowerCase();
    if (authType === 'bearer') {
      const token = process.env[this.cfg.bearerTokenEnvVar || 'WITSML_BEARER_TOKEN'] || '';
      if (token) headers.Authorization = `Bearer ${token}`;
    } else if (authType === 'basic') {
      const user = process.env[this.cfg.usernameEnvVar || 'WITSML_USERNAME'] || '';
      const pass = process.env[this.cfg.passwordEnvVar || 'WITSML_PASSWORD'] || '';
      if (user) {
        headers.Authorization = `Basic ${Buffer.from(`${user}:${pass}`, 'utf8').toString('base64')}`;
      }
    }
    return headers;
  }

  _soapEnvelope(bodyInner) {
    const ns = this.cfg.soapVersion === '1.2'
      ? 'http://www.w3.org/2003/05/soap-envelope'
      : 'http://schemas.xmlsoap.org/soap/envelope/';
    return `<?xml version="1.0" encoding="utf-8"?>`
      + `<soap:Envelope xmlns:soap="${ns}" xmlns:wmls="http://www.witsml.org/message/120">`
      + `<soap:Body>${bodyInner}</soap:Body>`
      + `</soap:Envelope>`;
  }

  _httpPost(bodyXml, action) {
    const urlObj = validateWitsmlUrl(this.cfg.endpointUrl, this.securityCfg);
    const headers = this._buildHeaders(action);
    const payload = Buffer.from(bodyXml, 'utf8');
    headers['Content-Length'] = payload.length;

    const isHttps = urlObj.protocol === 'https:';
    const transport = isHttps ? https : http;
    const reqOpts = {
      method: 'POST',
      hostname: urlObj.hostname,
      port: urlObj.port || (isHttps ? 443 : 80),
      path: urlObj.pathname + urlObj.search,
      headers,
      timeout: Number(this.cfg.timeoutMs) || 15000,
    };
    if (isHttps) reqOpts.rejectUnauthorized = this.cfg.rejectUnauthorized !== false;

    return new Promise((resolve, reject) => {
      const req = transport.request(reqOpts, (res) => {
        const chunks = [];
        let total = 0;
        res.on('data', (c) => {
          total += c.length;
          if (total > 20 * 1024 * 1024) {
            req.destroy(new Error('Respuesta SOAP excede 20 MB.'));
            return;
          }
          chunks.push(c);
        });
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          if (res.statusCode && res.statusCode >= 400) {
            reject(new Error(`HTTP ${res.statusCode} desde servidor WITSML`));
            return;
          }
          resolve(text);
        });
      });
      req.on('timeout', () => req.destroy(new Error('Timeout en solicitud SOAP WITSML')));
      req.on('error', reject);
      req.write(payload);
      req.end();
    });
  }

  _findResponseObj(parsed, respName) {
    const env = parsed.Envelope || parsed;
    const body = env.Body || env;
    if (body[respName]) return body[respName];
    for (const k of Object.keys(body)) {
      if (k.toLowerCase().includes(respName.toLowerCase())) return body[k];
    }
    return {};
  }

  async getVersion() {
    const xml = this._soapEnvelope('<wmls:WMLS_GetVersion/>');
    const raw = await this._httpPost(xml, 'WMLS_GetVersion');
    const parsed = parseXmlSafe(raw);
    const resp = this._findResponseObj(parsed, 'WMLS_GetVersionResponse');
    const versions = extractText(resp.Result).split(',').map((s) => s.trim()).filter(Boolean);
    if (versions.includes(this.cfg.preferredVersion || '1.4.1.1')) {
      this.activeVersion = this.cfg.preferredVersion || '1.4.1.1';
    } else if (versions.includes(this.cfg.fallbackVersion || '1.3.1.1')) {
      this.activeVersion = this.cfg.fallbackVersion || '1.3.1.1';
    } else if (versions.length) {
      this.activeVersion = versions[0];
    }
    return { versions, selected: this.activeVersion };
  }

  async getCap() {
    const xml = this._soapEnvelope(`<wmls:WMLS_GetCap><OptionsIn>dataVersion=${escapeXml(this.activeVersion)}</OptionsIn></wmls:WMLS_GetCap>`);
    const raw = await this._httpPost(xml, 'WMLS_GetCap');
    const parsed = parseXmlSafe(raw);
    const resp = this._findResponseObj(parsed, 'WMLS_GetCapResponse');
    const code = Number(extractText(resp.Result));
    const capOut = extractText(resp.CapabilitiesOut);
    this.serverCaps = { code, raw: capOut, parsed: capOut ? parseXmlSafe(capOut) : null };
    return this.serverCaps;
  }

  async getBaseMsg(returnValue) {
    const xml = this._soapEnvelope(`<wmls:WMLS_GetBaseMsg><ReturnValueIn>${Number(returnValue) || 0}</ReturnValueIn></wmls:WMLS_GetBaseMsg>`);
    const raw = await this._httpPost(xml, 'WMLS_GetBaseMsg');
    const parsed = parseXmlSafe(raw);
    const resp = this._findResponseObj(parsed, 'WMLS_GetBaseMsgResponse');
    return extractText(resp.Result);
  }

  async getFromStore(wmlTypeIn, queryXml, opts = {}) {
    const returnElements = opts.returnElements || 'header-only';
    const maxNodes = Number(opts.maxReturnNodes || this.cfg.maxReturnNodes) || 500;
    const optionsInParts = [`returnElements=${returnElements}`];
    if (maxNodes > 0 && returnElements !== 'id-only') optionsInParts.push(`maxReturnNodes=${maxNodes}`);
    const body = `<wmls:WMLS_GetFromStore>`
      + `<WMLtypeIn>${escapeXml(wmlTypeIn)}</WMLtypeIn>`
      + `<QueryIn>${escapeXml(queryXml)}</QueryIn>`
      + `<OptionsIn>${escapeXml(optionsInParts.join(';'))}</OptionsIn>`
      + `<CapabilitiesIn></CapabilitiesIn>`
      + `</wmls:WMLS_GetFromStore>`;
    const raw = await this._httpPost(this._soapEnvelope(body), 'WMLS_GetFromStore');
    const parsed = parseXmlSafe(raw);
    const resp = this._findResponseObj(parsed, 'WMLS_GetFromStoreResponse');
    const resultCode = Number(extractText(resp.Result));
    const xmlOut = extractText(resp.XMLout);
    const suppMsg = extractText(resp.SuppMsgOut);
    const data = xmlOut ? parseXmlSafe(xmlOut) : {};
    return {
      resultCode, // 1 = OK, 2 = partial/more pages
      partial: resultCode === 2,
      suppMsg,
      data,
    };
  }

  _wrapQuery(pluralTag, innerXml) {
    const ns = this.activeVersion.startsWith('1.3')
      ? 'http://www.witsml.org/schemas/131'
      : 'http://www.witsml.org/schemas/1series';
    return `<${pluralTag} xmlns="${ns}" version="${escapeXml(this.activeVersion)}">${innerXml}</${pluralTag}>`;
  }

  async listWells() {
    const q = this._wrapQuery('wells', '<well uid=""><name/><numAPI/><operator/><country/><timeZone/></well>');
    const res = await this.getFromStore('well', q, { returnElements: 'header-only' });
    const wells = asArray(res.data?.wells?.well);
    return wells.map((w) => ({
      uid: w['@_uid'] || '',
      name: extractText(w.name),
      api: extractText(w.numAPI),
      operator: extractText(w.operator),
      country: extractText(w.country),
      timeZone: extractText(w.timeZone) || 'Z',
    }));
  }

  async listWellbores(uidWell) {
    const q = this._wrapQuery('wellbores', `<wellbore uidWell="${escapeXml(uidWell)}" uid=""><name/><mdCurrent/><tvdCurrent/><isActive/></wellbore>`);
    const res = await this.getFromStore('wellbore', q, { returnElements: 'header-only' });
    return asArray(res.data?.wellbores?.wellbore).map((wb) => ({
      uidWell: wb['@_uidWell'] || uidWell,
      uid: wb['@_uid'] || '',
      name: extractText(wb.name),
      mdCurrent: Number(extractText(wb.mdCurrent)) || null,
      tvdCurrent: Number(extractText(wb.tvdCurrent)) || null,
      isActive: extractText(wb.isActive) === 'true',
    }));
  }

  async listObjects(wmlType, uidWell, uidWellbore) {
    const pluralMap = {
      log: 'logs',
      trajectory: 'trajectorys',
      mudLog: 'mudLogs',
      message: 'messages',
      bhaRun: 'bhaRuns',
      tubular: 'tubulars',
      formationMarker: 'formationMarkers',
      wbGeometry: 'wbGeometrys',
    };
    const plural = pluralMap[wmlType];
    if (!plural) throw new Error(`Tipo de objeto WITSML no soportado: ${wmlType}`);
    const extra = wmlType === 'log'
      ? '<indexType/><indexCurve/><startIndex/><endIndex/><startDateTimeIndex/><endDateTimeIndex/><objectGrowing/><logCurveInfo><mnemonic/><unit/><curveDescription/><typeLogData/></logCurveInfo>'
      : '';
    const q = this._wrapQuery(plural, `<${wmlType} uidWell="${escapeXml(uidWell)}" uidWellbore="${escapeXml(uidWellbore)}" uid=""><name/>${extra}</${wmlType}>`);
    const res = await this.getFromStore(wmlType, q, { returnElements: 'header-only' });
    const items = asArray(res.data?.[plural]?.[wmlType]);
    return items.map((it) => {
      const curves = asArray(it.logCurveInfo).map((c) => ({
        mnemonic: extractText(c.mnemonic),
        unit: extractText(c.unit),
        description: extractText(c.curveDescription),
        dataType: extractText(c.typeLogData),
      }));
      return {
        type: wmlType,
        uidWell: it['@_uidWell'] || uidWell,
        uidWellbore: it['@_uidWellbore'] || uidWellbore,
        uid: it['@_uid'] || '',
        name: extractText(it.name),
        indexType: extractText(it.indexType) || null,
        indexCurve: extractText(it.indexCurve) || null,
        startIndex: extractText(it.startIndex) || extractText(it.startDateTimeIndex) || null,
        endIndex: extractText(it.endIndex) || extractText(it.endDateTimeIndex) || null,
        objectGrowing: extractText(it.objectGrowing) === 'true',
        curves,
      };
    });
  }

  async fetchLogData({ uidWell, uidWellbore, uidLog, indexType = 'measured depth', startIndex = null, endIndex = null, curves = null }) {
    const isTime = String(indexType).toLowerCase().includes('time');
    const idxTag = isTime
      ? `${startIndex ? `<startDateTimeIndex>${escapeXml(startIndex)}</startDateTimeIndex>` : ''}${endIndex ? `<endDateTimeIndex>${escapeXml(endIndex)}</endDateTimeIndex>` : ''}`
      : `${startIndex !== null && startIndex !== undefined ? `<startIndex>${escapeXml(startIndex)}</startIndex>` : ''}${endIndex !== null && endIndex !== undefined ? `<endIndex>${escapeXml(endIndex)}</endIndex>` : ''}`;
    const curveFilter = Array.isArray(curves) && curves.length
      ? curves.map((c) => `<logCurveInfo><mnemonic>${escapeXml(c)}</mnemonic></logCurveInfo>`).join('')
      : '';
    const q = this._wrapQuery('logs', `<log uidWell="${escapeXml(uidWell)}" uidWellbore="${escapeXml(uidWellbore)}" uid="${escapeXml(uidLog)}">${idxTag}${curveFilter}</log>`);
    const res = await this.getFromStore('log', q, { returnElements: 'data-only', maxReturnNodes: this.cfg.maxReturnNodes || 500 });
    const logNode = asArray(res.data?.logs?.log)[0];
    if (!logNode) return { mnemonics: [], units: [], rows: [], partial: false, isTime };

    // Support both WITSML 1.4.1.1 (logData.mnemonicList + logData.data) and 1.3.1.1
    const ld = asArray(logNode.logData)[0] || {};
    const mnemonics = extractText(ld.mnemonicList).split(',').map((s) => s.trim()).filter(Boolean);
    const units = extractText(ld.unitList).split(',').map((s) => s.trim());
    const dataLines = asArray(ld.data);
    const rows = [];
    for (const dl of dataLines) {
      const text = extractText(dl);
      if (!text) continue;
      const parts = text.split(',');
      const row = { index: null, values: {}, units: {}, qcIssues: [] };
      for (let i = 0; i < mnemonics.length; i++) {
        const mn = mnemonics[i];
        const rawVal = parts[i] !== undefined ? String(parts[i]).trim() : '';
        if (i === 0) {
          row.index = isTime ? rawVal : (rawVal === '' ? null : Number(rawVal));
        }
        if (units[i]) row.units[mn] = units[i];
        if (rawVal === '' || /^nan$/i.test(rawVal) || /^null$/i.test(rawVal) || rawVal === '-999.25') {
          row.values[mn] = null;
          if (i > 0) row.qcIssues.push(`null:${mn}`);
        } else if (i === 0 && isTime) {
          row.values[mn] = rawVal;
        } else {
          const n = Number(rawVal);
          if (Number.isFinite(n)) row.values[mn] = n;
          else {
            row.values[mn] = rawVal; // preserve text/enum curve if any
          }
        }
      }
      if (row.index !== null && row.index !== '') rows.push(row);
    }

    // Sort monotonically if server returned out-of-order rows; detect duplicates
    let outOfOrder = false;
    let duplicates = 0;
    const seenIdx = new Set();
    const dedup = [];
    for (let i = 0; i < rows.length; i++) {
      const k = String(rows[i].index);
      if (seenIdx.has(k)) {
        duplicates += 1;
        continue;
      }
      seenIdx.add(k);
      if (i > 0) {
        const prev = rows[i - 1].index;
        const curr = rows[i].index;
        if (!isTime && Number(curr) < Number(prev)) outOfOrder = true;
        else if (isTime && String(curr) < String(prev)) outOfOrder = true;
      }
      dedup.push(rows[i]);
    }
    if (outOfOrder) {
      dedup.sort((a, b) => isTime ? String(a.index).localeCompare(String(b.index)) : Number(a.index) - Number(b.index));
    }

    return {
      mnemonics,
      units,
      rows: dedup,
      partial: res.partial,
      isTime,
      outOfOrder,
      duplicates,
      suppMsg: res.suppMsg,
    };
  }

  async fetchDesignObjects(uidWell, uidWellbore) {
    const out = { trajectory: [], mudLog: [], formationMarker: [], wbGeometry: [], tubular: [], bhaRun: [], message: [] };
    for (const t of Object.keys(out)) {
      try {
        const plural = t === 'trajectory' ? 'trajectorys' : t === 'wbGeometry' ? 'wbGeometrys' : `${t}s`;
        const q = this._wrapQuery(plural, `<${t} uidWell="${escapeXml(uidWell)}" uidWellbore="${escapeXml(uidWellbore)}" uid=""/>`);
        const res = await this.getFromStore(t, q, { returnElements: 'all', maxReturnNodes: 500 });
        out[t] = asArray(res.data?.[plural]?.[t]);
      } catch (err) {
        this.logger.warn('witsml_design_fetch_failed', { type: t, error: err.message });
      }
    }
    return out;
  }
}

/**
 * Núcleo de la Pasarela (WS v1 + ring buffer + backpressure + WITSML poller + WITS0 listener)
 */
class RoplogGateway extends EventEmitter {
  constructor(userConfig = {}) {
    super();
    this.config = deepMerge(DEFAULT_CONFIG, userConfig);
    if (this.config.allowWriteOperations === true) {
      throw new Error('Política de seguridad: esta pasarela solo opera en modo de solo lectura (allowWriteOperations debe ser false).');
    }
    this.logger = createLogger(this.config);
    this.wits0Map = loadJsonFileSafe(this.config.wits0.mapFile, { items: {} });
    this.mnemonicDict = loadJsonFileSafe(this.config.witsml.mnemonicMapFile, { mnemonics: {} });
    this.wits0Parser = new Wits0Parser(this.wits0Map, { sourceTimezoneOffsetMin: this.config.wits0.sourceTimezoneOffsetMin });
    this.witsmlClient = this.config.witsml.enabled
      ? new WitsmlSoapClient(this.config.witsml, this.config.security, this.logger)
      : null;

    // Runtime auth token (env var or ephemeral random bytes in memory; NEVER hardcoded)
    const envVar = this.config.auth.tokenEnvVar || 'GATEWAY_AUTH_TOKEN';
    this.authToken = process.env[envVar] || (this.config.auth.allowEphemeralToken ? crypto.randomBytes(24).toString('hex') : '');
    this.tokenIsEphemeral = !process.env[envVar] && Boolean(this.authToken);

    this.seq = 0;
    this.ring = []; // { seq, msg }
    this.maxRing = Number(this.config.server.ringBufferSize) || 10000;
    this.batchQueue = [];
    this.batchTimer = null;
    this.hbTimer = null;
    this.clients = new Set();
    this.subscriptions = new Map(); // subId -> { type, uidWell, uidWellbore, uidLog, indexType, lastIndex, timer, reindexDetected }
    this.wits0Socket = null;
    this.wits0TcpServer = null;
    this.wits0Serial = null;
    this.wits0ReconnectAttempt = 0;
    this.wits0ReconnectTimer = null;
    this.startedAt = new Date().toISOString();
    this.stopped = false;
    this.metrics = {
      wsConnectionsTotal: 0,
      wsActive: 0,
      messagesIn: 0,
      messagesOut: 0,
      rowsStreamed: 0,
      decimatedRows: 0,
      errors: 0,
      reconnects: 0,
      wits0FramesOk: 0,
      wits0FramesCorrupt: 0,
      witsmlPollsOk: 0,
      witsmlPollsErr: 0,
      startedAt: this.startedAt,
    };
  }

  _nextSeq() {
    this.seq += 1;
    return this.seq;
  }

  _pushRing(envelope) {
    this.ring.push(envelope);
    if (this.ring.length > this.maxRing) {
      this.ring.splice(0, this.ring.length - this.maxRing);
    }
  }

  _enqueueDataRow(source, subId, row) {
    this.batchQueue.push({ source, subId, row });
    if (this.batchQueue.length > (Number(this.config.server.backpressureQueueLimit) || 4000)) {
      // Decimate oldest non-critical rows by keeping every 2nd row to bound memory
      const keep = [];
      let dropped = 0;
      for (let i = 0; i < this.batchQueue.length; i++) {
        if (i < this.batchQueue.length - 1000 && i % 2 === 1) dropped += 1;
        else keep.push(this.batchQueue[i]);
      }
      this.batchQueue = keep;
      this.metrics.decimatedRows += dropped;
      this._broadcastEnvelope({
        v: PROTOCOL_VERSION,
        type: 'status',
        seq: this._nextSeq(),
        serverTs: Date.now(),
        payload: { state: 'DEGRADED', reason: 'backpressure_decimation', decimatedRows: dropped },
      });
    }
    const maxBatch = Number(this.config.server.batchMaxRows) || 500;
    if (this.batchQueue.length >= maxBatch) {
      this._flushBatch();
    } else if (!this.batchTimer) {
      const waitMs = Math.min(250, Number(this.config.server.batchFlushMs) || 250);
      this.batchTimer = setTimeout(() => this._flushBatch(), waitMs);
    }
  }

  _flushBatch() {
    if (this.batchTimer) {
      clearTimeout(this.batchTimer);
      this.batchTimer = null;
    }
    if (!this.batchQueue.length) return;
    const maxBatch = Number(this.config.server.batchMaxRows) || 500;
    while (this.batchQueue.length > 0) {
      const slice = this.batchQueue.splice(0, maxBatch);
      const first = slice[0];
      const msg = {
        v: PROTOCOL_VERSION,
        type: 'data',
        seq: this._nextSeq(),
        serverTs: Date.now(),
        source: first.source,
        subId: first.subId,
        rows: slice.map((x) => x.row),
      };
      this.metrics.rowsStreamed += slice.length;
      this._pushRing(msg);
      this._broadcastEnvelope(msg);
    }
  }

  _broadcastEvent(source, level, code, message, extra = {}) {
    const msg = {
      v: PROTOCOL_VERSION,
      type: 'event',
      seq: this._nextSeq(),
      serverTs: Date.now(),
      source,
      level,
      code,
      message: String(message),
      ...extra,
    };
    this._pushRing(msg);
    this._broadcastEnvelope(msg);
  }

  _broadcastEnvelope(msg) {
    const encoded = JSON.stringify(msg);
    for (const c of this.clients) {
      if (!c.authed || c.ws.readyState !== 1) continue;
      if (msg.type === 'data' && c.subscribedIds.size > 0 && msg.subId && !c.subscribedIds.has(msg.subId)) continue;
      // Backpressure per socket
      if (c.ws.bufferedAmount > 2 * 1024 * 1024 && msg.type === 'data') {
        this.metrics.decimatedRows += (msg.rows?.length || 1);
        continue;
      }
      try {
        c.ws.send(encoded);
        this.metrics.messagesOut += 1;
      } catch (_) {}
    }
  }

  _send(client, obj) {
    if (client.ws.readyState !== 1) return;
    try {
      client.ws.send(JSON.stringify({ v: PROTOCOL_VERSION, serverTs: Date.now(), ...obj }));
      this.metrics.messagesOut += 1;
    } catch (_) {}
  }

  _handleClientMessage(client, rawData) {
    this.metrics.messagesIn += 1;
    const now = Date.now();
    if (now - client.rateWindowStart >= 1000) {
      client.rateWindowStart = now;
      client.rateCount = 0;
    }
    client.rateCount += 1;
    if (client.rateCount > (Number(this.config.server.maxRequestsPerSec) || 40)) {
      this._send(client, { type: 'error', code: 'RATE_LIMIT', message: 'Límite de solicitudes por segundo excedido.' });
      return;
    }

    let msg;
    try {
      msg = JSON.parse(typeof rawData === 'string' ? rawData : rawData.toString('utf8'));
    } catch (_) {
      this._send(client, { type: 'error', code: 'BAD_JSON', message: 'Mensaje JSON inválido.' });
      return;
    }
    if (!msg || typeof msg !== 'object' || msg.v !== PROTOCOL_VERSION || typeof msg.type !== 'string') {
      this._send(client, { type: 'error', code: 'BAD_SCHEMA', message: 'Se requiere esquema { v: "v1", type: string }.' });
      return;
    }

    if (msg.type === 'hello') {
      if (this.config.auth.required) {
        const provided = String(msg.token || '');
        if (!this.authToken || !safeEqualStr(provided, this.authToken)) {
          this.metrics.errors += 1;
          this._send(client, { type: 'error', id: msg.id, code: 'UNAUTHORIZED', message: 'Token de sesión inválido o ausente.' });
          client.ws.close(4001, 'Unauthorized');
          return;
        }
      }
      client.authed = true;
      this._send(client, {
        type: 'caps',
        id: msg.id,
        seq: this.seq,
        readOnly: true,
        protocolVersion: PROTOCOL_VERSION,
        sources: {
          witsml: { enabled: Boolean(this.config.witsml.enabled), version: this.witsmlClient?.activeVersion || this.config.witsml.preferredVersion },
          wits0: { enabled: Boolean(this.config.wits0.enabled), mode: this.config.wits0.mode },
        },
        batchFlushMs: this.config.server.batchFlushMs,
        batchMaxRows: this.config.server.batchMaxRows,
        heartbeatMs: this.config.server.heartbeatMs,
        ringBufferSize: this.maxRing,
        wits0MapItems: Object.keys(this.wits0Map?.items || {}).length,
      });
      return;
    }

    if (!client.authed) {
      this._send(client, { type: 'error', id: msg.id, code: 'NOT_AUTHENTICATED', message: 'Envíe hello con token válido primero.' });
      return;
    }

    if (msg.type === 'ping') {
      this._send(client, { type: 'hb', id: msg.id, clientTs: msg.clientTs || null, seq: this.seq });
      return;
    }

    if (msg.type === 'resume') {
      const sinceSeq = Number(msg.lastSeq);
      if (!Number.isFinite(sinceSeq) || sinceSeq < 0) {
        this._send(client, { type: 'error', id: msg.id, code: 'BAD_SEQ', message: 'lastSeq inválido.' });
        return;
      }
      const oldest = this.ring.length ? this.ring[0].seq : this.seq + 1;
      if (sinceSeq < oldest - 1) {
        this._send(client, {
          type: 'status',
          id: msg.id,
          seq: this.seq,
          state: 'GAP_WARNING',
          reason: 'resume_out_of_ring',
          oldestAvailableSeq: oldest,
          currentSeq: this.seq,
        });
      }
      const missed = this.ring.filter((r) => r.seq > sinceSeq);
      for (const r of missed) {
        this._send(client, { ...r, replayed: true });
      }
      this._send(client, { type: 'status', id: msg.id, seq: this.seq, state: 'RESUMED', replayedCount: missed.length });
      return;
    }

    if (msg.type === 'list') {
      this._handleList(client, msg).catch((err) => {
        this.metrics.errors += 1;
        this._send(client, { type: 'error', id: msg.id, code: 'LIST_FAILED', message: err.message });
      });
      return;
    }

    if (msg.type === 'subscribe') {
      this._handleSubscribe(client, msg).catch((err) => {
        this.metrics.errors += 1;
        this._send(client, { type: 'error', id: msg.id, code: 'SUBSCRIBE_FAILED', message: err.message });
      });
      return;
    }

    if (msg.type === 'unsubscribe') {
      const subId = String(msg.subId || '');
      client.subscribedIds.delete(subId);
      const stillUsed = [...this.clients].some((c) => c.subscribedIds.has(subId));
      if (!stillUsed && this.subscriptions.has(subId)) {
        const sub = this.subscriptions.get(subId);
        if (sub.timer) clearInterval(sub.timer);
        this.subscriptions.delete(subId);
      }
      this._send(client, { type: 'status', id: msg.id, subId, state: 'UNSUBSCRIBED' });
      return;
    }

    this._send(client, { type: 'error', id: msg.id, code: 'UNKNOWN_TYPE', message: `Tipo no soportado: ${msg.type}` });
  }

  async _handleList(client, msg) {
    const scope = String(msg.scope || 'wells');
    if (scope === 'wits0Map') {
      this._send(client, { type: 'items', id: msg.id, scope, items: this.wits0Map?.items || {} });
      return;
    }
    if (scope === 'mnemonics') {
      this._send(client, { type: 'items', id: msg.id, scope, items: this.mnemonicDict?.mnemonics || {} });
      return;
    }
    if (!this.witsmlClient) {
      this._send(client, { type: 'items', id: msg.id, scope, items: [], note: 'WITSML no habilitado en pasarela.' });
      return;
    }
    if (scope === 'wells') {
      const wells = await this.witsmlClient.listWells();
      this._send(client, { type: 'items', id: msg.id, scope, items: wells });
      return;
    }
    if (scope === 'wellbores') {
      const items = await this.witsmlClient.listWellbores(String(msg.uidWell || ''));
      this._send(client, { type: 'items', id: msg.id, scope, items });
      return;
    }
    if (scope === 'objects') {
      const objType = String(msg.objectType || 'log');
      const items = await this.witsmlClient.listObjects(objType, String(msg.uidWell || ''), String(msg.uidWellbore || ''));
      this._send(client, { type: 'items', id: msg.id, scope, objectType: objType, items });
      return;
    }
    if (scope === 'design') {
      const bundle = await this.witsmlClient.fetchDesignObjects(String(msg.uidWell || ''), String(msg.uidWellbore || ''));
      this._send(client, { type: 'items', id: msg.id, scope, items: bundle });
      return;
    }
    throw new Error(`Scope de list no soportado: ${scope}`);
  }

  async _handleSubscribe(client, msg) {
    const source = String(msg.source || 'witsml');
    if (source === 'wits0') {
      const subId = 'wits0:live';
      client.subscribedIds.add(subId);
      this._send(client, {
        type: 'header',
        id: msg.id,
        subId,
        source: 'WITS0',
        indexType: 'time',
        map: this.wits0Map?.items || {},
      });
      this._send(client, { type: 'status', id: msg.id, subId, state: 'SUBSCRIBED', source: 'WITS0' });
      return;
    }

    if (!this.witsmlClient) throw new Error('WITSML no está habilitado en esta pasarela.');
    const uidWell = String(msg.uidWell || '');
    const uidWellbore = String(msg.uidWellbore || '');
    const uidLog = String(msg.uidLog || '');
    if (!uidWell || !uidWellbore || !uidLog) throw new Error('Se requieren uidWell, uidWellbore y uidLog.');
    const subId = `witsml:${uidWell}:${uidWellbore}:${uidLog}`;
    client.subscribedIds.add(subId);

    if (!this.subscriptions.has(subId)) {
      const objs = await this.witsmlClient.listObjects('log', uidWell, uidWellbore);
      const header = objs.find((o) => o.uid === uidLog) || { uidWell, uidWellbore, uid: uidLog, indexType: 'measured depth', curves: [] };
      const sub = {
        subId,
        source: 'WITSML',
        uidWell,
        uidWellbore,
        uidLog,
        indexType: header.indexType || 'measured depth',
        curves: Array.isArray(msg.curves) ? msg.curves : null,
        lastIndex: msg.startIndex ?? null,
        lastIndexNum: Number.isFinite(Number(msg.startIndex)) ? Number(msg.startIndex) : null,
        header,
        timer: null,
        polling: false,
      };
      this.subscriptions.set(subId, sub);
      this._send(client, { type: 'header', id: msg.id, subId, source: 'WITSML', header });
      await this._pollWitsmlSub(sub);
      const pollMs = Math.max(500, Number(this.config.witsml.pollIntervalMs) || 2000);
      sub.timer = setInterval(() => {
        if (!this.stopped) this._pollWitsmlSub(sub);
      }, pollMs);
    } else {
      const sub = this.subscriptions.get(subId);
      this._send(client, { type: 'header', id: msg.id, subId, source: 'WITSML', header: sub.header });
    }
    this._send(client, { type: 'status', id: msg.id, subId, state: 'SUBSCRIBED', source: 'WITSML' });
  }

  async _pollWitsmlSub(sub) {
    if (sub.polling) return;
    sub.polling = true;
    try {
      const isTime = String(sub.indexType || '').toLowerCase().includes('time');
      let hasMore = true;
      let pages = 0;
      while (hasMore && pages < 5) {
        pages += 1;
        const chunk = await this.witsmlClient.fetchLogData({
          uidWell: sub.uidWell,
          uidWellbore: sub.uidWellbore,
          uidLog: sub.uidLog,
          indexType: sub.indexType,
          startIndex: sub.lastIndex,
          curves: sub.curves,
        });
        this.metrics.witsmlPollsOk += 1;

        if (chunk.outOfOrder || chunk.duplicates > 0) {
          this._broadcastEvent('WITSML', 'warn', 'DATA_ORDER_QC', `Curva con ${chunk.duplicates} duplicados${chunk.outOfOrder ? ' y filas fuera de orden reordenadas' : ''}.`, { subId: sub.subId });
        }

        const freshRows = [];
        for (const r of chunk.rows) {
          if (sub.lastIndex !== null) {
            if (isTime && String(r.index) <= String(sub.lastIndex)) continue;
            if (!isTime && Number(r.index) <= Number(sub.lastIndex)) continue;
          }
          freshRows.push({
            source: 'WITSML',
            index: r.index,
            ts: isTime ? String(r.index) : new Date().toISOString(),
            values: r.values,
            units: r.units,
            qcIssues: r.qcIssues,
          });
        }

        // Reindex detection: server returned data strictly older than lastIndex
        if (chunk.rows.length > 0 && freshRows.length === 0 && sub.lastIndex !== null) {
          const maxReturned = chunk.rows[chunk.rows.length - 1].index;
          const reindexed = isTime ? String(maxReturned) < String(sub.lastIndex) : Number(maxReturned) < Number(sub.lastIndex);
          if (reindexed) {
            this._broadcastEvent('WITSML', 'warn', 'LOG_REINDEXED', 'Se detectó reindexación en el log WITSML; cursor reiniciado.', { subId: sub.subId });
            sub.lastIndex = null;
          }
        }

        if (freshRows.length > 0) {
          sub.lastIndex = freshRows[freshRows.length - 1].index;
          for (const fr of freshRows) {
            this._enqueueDataRow('WITSML', sub.subId, fr);
          }
        }
        hasMore = Boolean(chunk.partial && freshRows.length > 0);
      }
    } catch (err) {
      this.metrics.witsmlPollsErr += 1;
      this.metrics.errors += 1;
      this.logger.warn('witsml_poll_error', { subId: sub.subId, error: err.message });
      this._broadcastEvent('WITSML', 'error', 'WITSML_POLL_ERROR', err.message, { subId: sub.subId });
    } finally {
      sub.polling = false;
    }
  }

  _onWits0Chunk(chunk) {
    const events = this.wits0Parser.push(chunk);
    for (const ev of events) {
      if (ev.type === 'frame') {
        this.metrics.wits0FramesOk += 1;
        this._enqueueDataRow('WITS0', 'wits0:live', {
          source: 'WITS0',
          recordType: ev.recordType,
          ts: ev.ts,
          values: ev.values,
          units: ev.units,
          qcIssues: ev.qcIssues,
          unmappedCount: ev.unmappedCount,
        });
      } else if (ev.type === 'corrupt') {
        this.metrics.wits0FramesCorrupt += 1;
        this._broadcastEvent('WITS0', 'warn', 'WITS0_CORRUPT_FRAME', ev.reason);
      }
    }
  }

  _startWits0Transport() {
    if (!this.config.wits0.enabled) return;
    const mode = this.config.wits0.mode || 'tcp-client';
    if (mode === 'tcp-client') {
      const connect = () => {
        if (this.stopped) return;
        const sock = net.createConnection({ host: this.config.wits0.host, port: Number(this.config.wits0.port) });
        this.wits0Socket = sock;
        sock.on('connect', () => {
          this.wits0ReconnectAttempt = 0;
          this.logger.info('wits0_tcp_connected', { host: this.config.wits0.host, port: this.config.wits0.port });
          this._broadcastEvent('WITS0', 'info', 'WITS0_CONNECTED', `Conectado TCP a ${this.config.wits0.host}:${this.config.wits0.port}`);
        });
        sock.on('data', (d) => this._onWits0Chunk(d));
        sock.on('error', (err) => {
          this.logger.warn('wits0_tcp_error', { error: err.message });
        });
        sock.on('close', () => {
          if (this.stopped) return;
          this.metrics.reconnects += 1;
          const base = Number(this.config.wits0.reconnectBaseMs) || 500;
          const max = Number(this.config.wits0.reconnectMaxMs) || 30000;
          const exp = Math.min(max, base * (2 ** this.wits0ReconnectAttempt));
          const jitter = Math.floor(Math.random() * Math.min(500, exp * 0.25));
          this.wits0ReconnectAttempt += 1;
          this._broadcastEvent('WITS0', 'warn', 'WITS0_RECONNECTING', `Conexión TCP cerrada; reintento en ${exp + jitter} ms.`);
          this.wits0ReconnectTimer = setTimeout(connect, exp + jitter);
        });
      };
      connect();
    } else if (mode === 'tcp-server') {
      this.wits0TcpServer = net.createServer((sock) => {
        this.logger.info('wits0_tcp_client_accepted', { remote: sock.remoteAddress });
        sock.on('data', (d) => this._onWits0Chunk(d));
        sock.on('error', (err) => this.logger.warn('wits0_client_err', { error: err.message }));
      });
      this.wits0TcpServer.listen(Number(this.config.wits0.port), this.config.server.host, () => {
        this.logger.info('wits0_tcp_server_listening', { port: this.config.wits0.port });
      });
    } else if (mode === 'serial') {
      try {
        const { SerialPort } = require('serialport');
        this.wits0Serial = new SerialPort({
          path: this.config.wits0.serialPath,
          baudRate: Number(this.config.wits0.baudRate) || 9600,
          dataBits: Number(this.config.wits0.dataBits) || 8,
          parity: this.config.wits0.parity || 'none',
          stopBits: Number(this.config.wits0.stopBits) || 1,
        });
        this.wits0Serial.on('data', (d) => this._onWits0Chunk(d));
        this.wits0Serial.on('error', (err) => this.logger.warn('wits0_serial_error', { error: err.message }));
      } catch (err) {
        this.logger.error('wits0_serial_unavailable', { error: 'Instale la dependencia opcional serialport para usar puerto serie.' });
      }
    }
  }

  async start() {
    this.stopped = false;
    if (this.witsmlClient) {
      try {
        const ver = await this.witsmlClient.getVersion();
        this.logger.info('witsml_version_detected', ver);
      } catch (err) {
        this.logger.warn('witsml_initial_version_failed', { error: err.message });
      }
    }

    const tlsCfg = this.config.server.tls || {};
    const onHealthReq = (req, res) => {
      if (req.url === '/health' || req.url === '/metrics') {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({
          status: 'ok',
          protocolVersion: PROTOCOL_VERSION,
          readOnly: true,
          uptimeSec: Math.round(process.uptime()),
          seq: this.seq,
          witsmlEnabled: Boolean(this.config.witsml.enabled),
          witsmlVersion: this.witsmlClient?.activeVersion || null,
          wits0Enabled: Boolean(this.config.wits0.enabled),
          metrics: { ...this.metrics, wsActive: this.clients.size },
        }));
      } else {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end('{"error":"not_found"}');
      }
    };

    if (tlsCfg.enabled) {
      const tlsOpts = {
        cert: fs.readFileSync(tlsCfg.certPath),
        key: fs.readFileSync(tlsCfg.keyPath),
      };
      if (tlsCfg.caPath) tlsOpts.ca = fs.readFileSync(tlsCfg.caPath);
      if (tlsCfg.requireClientCert) tlsOpts.requestCert = true;
      this.httpServer = https.createServer(tlsOpts, onHealthReq);
    } else {
      this.httpServer = http.createServer(onHealthReq);
    }

    const origins = new Set((this.config.server.originAllowlist || []).map((o) => String(o).toLowerCase()));
    this.wss = new WebSocketServer({
      server: this.httpServer,
      maxPayload: Number(this.config.server.maxMessageBytes) || 131072,
      verifyClient: (info, cb) => {
        if (this.clients.size >= (Number(this.config.server.maxConnections) || 16)) {
          cb(false, 429, 'Too many connections');
          return;
        }
        const origin = String(info.origin || '').toLowerCase();
        if (origins.size > 0 && origin && !origins.has(origin)) {
          this.logger.warn('ws_origin_blocked', { origin });
          cb(false, 403, 'Origin not allowed');
          return;
        }
        cb(true);
      },
    });

    this.wss.on('connection', (ws) => {
      const client = { ws, authed: false, subscribedIds: new Set(), rateWindowStart: Date.now(), rateCount: 0 };
      this.clients.add(client);
      this.metrics.wsConnectionsTotal += 1;
      ws.on('message', (data) => this._handleClientMessage(client, data));
      ws.on('close', () => {
        this.clients.delete(client);
      });
      ws.on('error', () => {
        this.clients.delete(client);
      });
    });

    await new Promise((resolve) => {
      this.httpServer.listen(Number(this.config.server.port), this.config.server.host, resolve);
    });

    this.hbTimer = setInterval(() => {
      this._broadcastEnvelope({ v: PROTOCOL_VERSION, type: 'hb', seq: this.seq, serverTs: Date.now() });
    }, Number(this.config.server.heartbeatMs) || 10000);

    this._startWits0Transport();

    const addr = this.httpServer.address();
    const scheme = tlsCfg.enabled ? 'wss' : 'ws';
    this.logger.info('gateway_started', {
      url: `${scheme}://${this.config.server.host}:${addr.port}`,
      readOnly: true,
      tls: Boolean(tlsCfg.enabled),
      ephemeralTokenActive: this.tokenIsEphemeral,
      xmlParser: FastXmlParserClass ? 'fast-xml-parser' : 'builtin-safe-xml',
    });
    if (this.tokenIsEphemeral && process.env.ROPLOG_QUIET_TOKEN !== '1') {
      process.stdout.write(`[BOOTSTRAP] Token efímero en memoria (solo para esta sesión, configúrelo con ${this.config.auth.tokenEnvVar || 'GATEWAY_AUTH_TOKEN'}): ${this.authToken}\n`);
    }
    return { port: addr.port, host: this.config.server.host, scheme };
  }

  async stop() {
    this.stopped = true;
    if (this.batchTimer) { clearTimeout(this.batchTimer); this.batchTimer = null; }
    if (this.hbTimer) { clearInterval(this.hbTimer); this.hbTimer = null; }
    if (this.wits0ReconnectTimer) { clearTimeout(this.wits0ReconnectTimer); this.wits0ReconnectTimer = null; }
    for (const sub of this.subscriptions.values()) {
      if (sub.timer) clearInterval(sub.timer);
    }
    this.subscriptions.clear();
    if (this.wits0Socket) { this.wits0Socket.destroy(); this.wits0Socket = null; }
    if (this.wits0TcpServer) { await new Promise((r) => this.wits0TcpServer.close(r)); this.wits0TcpServer = null; }
    if (this.wits0Serial && this.wits0Serial.isOpen) { this.wits0Serial.close(); this.wits0Serial = null; }
    for (const c of this.clients) {
      try { c.ws.close(1000, 'shutdown'); } catch (_) {}
    }
    this.clients.clear();
    if (this.wss) { await new Promise((r) => this.wss.close(r)); this.wss = null; }
    if (this.httpServer) { await new Promise((r) => this.httpServer.close(r)); this.httpServer = null; }
  }
}

if (require.main === module) {
  const cfgPath = process.argv[2] || process.env.GATEWAY_CONFIG || path.join(__dirname, 'config.json');
  let userCfg = {};
  if (fs.existsSync(cfgPath)) {
    userCfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  }
  const gw = new RoplogGateway(userCfg);
  gw.start().catch((err) => {
    process.stderr.write(`Error iniciando gateway: ${err.message}\n`);
    process.exit(1);
  });
  const shutdown = () => gw.stop().then(() => process.exit(0));
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

module.exports = {
  RoplogGateway,
  Wits0Parser,
  WitsmlSoapClient,
  parseXmlSafe,
  redactSecrets,
  validateWitsmlUrl,
  PROTOCOL_VERSION,
  ALLOWED_WITSML_ACTIONS,
  FORBIDDEN_WITSML_ACTIONS,
};
