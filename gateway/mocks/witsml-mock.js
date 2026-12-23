'use strict';

/**
 * Servidor SOAP Mock WITSML 1.4.1.1 / 1.3.1.1 para pruebas locales (DEMO · DATOS SINTÉTICOS).
 * Sirve logs crecientes (profundidad y tiempo), trayectoria, mudLog, formationMarker,
 * wbGeometry, tubular, bhaRun y messages. Incluye nulos, duplicados, paginación y fuera de orden.
 */
const http = require('node:http');

function extractTag(xml, tag) {
  const re = new RegExp(`<(?:\\w+:)?${tag}[^>]*>([\\s\\S]*?)</(?:\\w+:)?${tag}>`, 'i');
  const m = re.exec(String(xml || ''));
  return m ? m[1] : '';
}

function unescapeXml(s) {
  return String(s || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function soapWrap(inner) {
  return `<?xml version="1.0" encoding="utf-8"?>`
    + `<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">`
    + `<soap:Body>${inner}</soap:Body>`
    + `</soap:Envelope>`;
}

function xmlEscape(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function createWitsmlMock(opts = {}) {
  const version = opts.version || '1.4.1.1';
  const maxPageRows = Number(opts.maxPageRows) || 4;
  const ns = version.startsWith('1.3') ? 'http://www.witsml.org/schemas/131' : 'http://www.witsml.org/schemas/1series';
  const depthRows = [];
  const timeRows = [];
  let baseMd = 6500;
  let baseEpoch = Date.UTC(2026, 5, 1, 12, 0, 0);
  let reindexOnce = false;

  const pushSample = (md, tsIso, optsRow = {}) => {
    const rop = optsRow.nullRop ? '' : (52 + Math.sin(md / 120) * 14).toFixed(2);
    const wob = (22 + Math.cos(md / 90) * 4).toFixed(2);
    const rpm = (115 + Math.sin(md / 200) * 12).toFixed(1);
    const tq = (14.5 + Math.sin(md / 60) * 2.1).toFixed(2);
    const spp = (2950 + Math.cos(md / 80) * 180).toFixed(0);
    const gpm = (580 + Math.sin(md / 150) * 25).toFixed(1);
    const mw = (11.2).toFixed(2);
    const ecd = (11.68 + Math.sin(md / 180) * 0.12).toFixed(2);
    const gas = (48 + Math.abs(Math.sin(md / 100)) * 55).toFixed(1);
    const hkld = (218 + (md - 6500) * 0.015).toFixed(1);
    depthRows.push({ md, line: `${md},${rop},${wob},${rpm},${tq},${spp},${gpm},${mw},${ecd},${gas},${hkld}` });
    timeRows.push({ ts: tsIso, line: `${tsIso},${md},${rop},${wob},${rpm},${tq},${spp},${gpm},${mw},${ecd},${gas},${hkld}` });
  };

  for (let i = 0; i < 6; i++) {
    baseMd += 10;
    baseEpoch += 2000;
    pushSample(baseMd, new Date(baseEpoch).toISOString(), { nullRop: i === 2 });
  }
  // Duplicate & out-of-order injection for QC testing
  if (opts.injectFaults !== false && depthRows.length >= 4) {
    depthRows.push({ ...depthRows[1] }); // duplicate
    const tmp = depthRows[3];
    depthRows[3] = depthRows[4];
    depthRows[4] = tmp; // out-of-order
  }

  let server = null;
  const requestsLog = [];

  const handler = (req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      const soapAction = String(req.headers.soapaction || '');
      requestsLog.push({ soapAction, bodyLen: body.length });

      // Read-only mock: explicitly reject write methods if attempted
      if (/AddToStore|UpdateInStore|DeleteFromStore/i.test(soapAction) || /AddToStore|UpdateInStore|DeleteFromStore/i.test(body)) {
        res.writeHead(403, { 'Content-Type': 'text/xml; charset=utf-8' });
        res.end(soapWrap('<Fault><faultstring>Read-only mock: write operations disabled</faultstring></Fault>'));
        return;
      }

      if (/WMLS_GetVersion/i.test(soapAction) || body.includes('WMLS_GetVersion')) {
        res.writeHead(200, { 'Content-Type': 'text/xml; charset=utf-8' });
        res.end(soapWrap(`<WMLS_GetVersionResponse><Result>${version === '1.4.1.1' ? '1.3.1.1,1.4.1.1' : '1.3.1.1'}</Result></WMLS_GetVersionResponse>`));
        return;
      }

      if (/WMLS_GetCap/i.test(soapAction) || body.includes('WMLS_GetCap')) {
        const capXml = `<capServers xmlns="${ns}" version="${version}"><capServer><name>DEMO-MOCK-WITSML</name><function name="WMLS_GetFromStore"><dataObject>well</dataObject><dataObject>wellbore</dataObject><dataObject>log</dataObject><dataObject>trajectory</dataObject><dataObject>mudLog</dataObject><dataObject>formationMarker</dataObject><dataObject>wbGeometry</dataObject><dataObject>tubular</dataObject><dataObject>bhaRun</dataObject><dataObject>message</dataObject></function></capServer></capServers>`;
        res.writeHead(200, { 'Content-Type': 'text/xml; charset=utf-8' });
        res.end(soapWrap(`<WMLS_GetCapResponse><Result>1</Result><CapabilitiesOut>${xmlEscape(capXml)}</CapabilitiesOut><SuppMsgOut>OK</SuppMsgOut></WMLS_GetCapResponse>`));
        return;
      }

      if (/WMLS_GetBaseMsg/i.test(soapAction) || body.includes('WMLS_GetBaseMsg')) {
        res.writeHead(200, { 'Content-Type': 'text/xml; charset=utf-8' });
        res.end(soapWrap('<WMLS_GetBaseMsgResponse><Result>OK</Result></WMLS_GetBaseMsgResponse>'));
        return;
      }

      if (/WMLS_GetFromStore/i.test(soapAction) || body.includes('WMLS_GetFromStore')) {
        const wmlType = extractTag(body, 'WMLtypeIn').trim();
        const queryIn = unescapeXml(extractTag(body, 'QueryIn'));
        const optionsIn = unescapeXml(extractTag(body, 'OptionsIn'));
        const isDataOnly = optionsIn.includes('returnElements=data-only');
        const mMax = /maxReturnNodes=(\d+)/.exec(optionsIn);
        const pageLimit = Math.min(mMax ? Number(mMax[1]) : maxPageRows, maxPageRows);

        let xmlOut = '';
        let resultCode = 1;

        if (wmlType === 'well') {
          xmlOut = `<wells xmlns="${ns}" version="${version}"><well uid="W-MOCK-01"><name>DEMO-MOCK-WITSML-01</name><numAPI>API-DEMO-001</numAPI><operator>Drilling ROPlog DEMO</operator><country>VE</country><timeZone>-04:00</timeZone></well></wells>`;
        } else if (wmlType === 'wellbore') {
          xmlOut = `<wellbores xmlns="${ns}" version="${version}"><wellbore uidWell="W-MOCK-01" uid="WB-01"><name>Pozo Principal</name><mdCurrent uom="ft">${baseMd}</mdCurrent><tvdCurrent uom="ft">${Math.round(baseMd * 0.91)}</tvdCurrent><isActive>true</isActive></wellbore></wellbores>`;
        } else if (wmlType === 'log') {
          const isTimeReq = queryIn.includes('LOG-TIME');
          if (!isDataOnly) {
            const curvesXml = ['ROP:ft/h', 'WOB:klb', 'RPM:rpm', 'TQA:klb-ft', 'SPPA:psi', 'TFLO:gpm', 'MWTI:ppg', 'ECDA:ppg', 'TGAS:u', 'HKLA:klb']
              .map((spec) => {
                const [mn, u] = spec.split(':');
                return `<logCurveInfo><mnemonic>${mn}</mnemonic><unit>${u}</unit><curveDescription>${mn} DEMO</curveDescription><typeLogData>double</typeLogData></logCurveInfo>`;
              }).join('');
            xmlOut = `<logs xmlns="${ns}" version="${version}">`
              + `<log uidWell="W-MOCK-01" uidWellbore="WB-01" uid="LOG-DEPTH"><name>Log Profundidad DEMO</name><indexType>measured depth</indexType><indexCurve>DMEA</indexCurve><startIndex uom="ft">${depthRows[0]?.md || 6500}</startIndex><endIndex uom="ft">${baseMd}</endIndex><objectGrowing>true</objectGrowing><logCurveInfo><mnemonic>DMEA</mnemonic><unit>ft</unit><curveDescription>Measured Depth</curveDescription><typeLogData>double</typeLogData></logCurveInfo>${curvesXml}</log>`
              + `<log uidWell="W-MOCK-01" uidWellbore="WB-01" uid="LOG-TIME"><name>Log Tiempo DEMO</name><indexType>date time</indexType><indexCurve>TIME</indexCurve><startDateTimeIndex>${timeRows[0]?.ts || ''}</startDateTimeIndex><endDateTimeIndex>${timeRows[timeRows.length - 1]?.ts || ''}</endDateTimeIndex><objectGrowing>true</objectGrowing><logCurveInfo><mnemonic>TIME</mnemonic><unit>s</unit><curveDescription>Timestamp UTC</curveDescription><typeLogData>date time</typeLogData></logCurveInfo><logCurveInfo><mnemonic>DMEA</mnemonic><unit>ft</unit><curveDescription>Measured Depth</curveDescription><typeLogData>double</typeLogData></logCurveInfo>${curvesXml}</log>`
              + `</logs>`;
          } else if (isTimeReq) {
            const startTs = extractTag(queryIn, 'startDateTimeIndex').trim();
            const filtered = startTs ? timeRows.filter((r) => r.ts > startTs) : timeRows;
            const slice = filtered.slice(0, pageLimit);
            resultCode = filtered.length > pageLimit ? 2 : 1;
            const dataXml = slice.map((r) => `<data>${xmlEscape(r.line)}</data>`).join('');
            xmlOut = `<logs xmlns="${ns}" version="${version}"><log uidWell="W-MOCK-01" uidWellbore="WB-01" uid="LOG-TIME"><logData><mnemonicList>TIME,DMEA,ROPA,WOBA,RPMA,TQA,SPPA,TFLO,MWTI,ECDA,TGAS,HKLA</mnemonicList><unitList>s,ft,ft/h,klb,rpm,klb-ft,psi,gpm,ppg,ppg,u,klb</unitList>${dataXml}</logData></log></logs>`;
          } else {
            const startMdRaw = extractTag(queryIn, 'startIndex').trim();
            const startMd = startMdRaw !== '' ? Number(startMdRaw) : -Infinity;
            const filtered = Number.isFinite(startMd) && startMd > -Infinity
              ? (reindexOnce ? depthRows.slice(0, 2) : depthRows.filter((r) => r.md > startMd))
              : depthRows;
            reindexOnce = false;
            const slice = filtered.slice(0, pageLimit);
            resultCode = filtered.length > pageLimit ? 2 : 1;
            const dataXml = slice.map((r) => `<data>${xmlEscape(r.line)}</data>`).join('');
            xmlOut = `<logs xmlns="${ns}" version="${version}"><log uidWell="W-MOCK-01" uidWellbore="WB-01" uid="LOG-DEPTH"><logData><mnemonicList>DMEA,ROPA,WOBA,RPMA,TQA,SPPA,TFLO,MWTI,ECDA,TGAS,HKLA</mnemonicList><unitList>ft,ft/h,klb,rpm,klb-ft,psi,gpm,ppg,ppg,u,klb</unitList>${dataXml}</logData></log></logs>`;
          }
        } else if (wmlType === 'trajectory') {
          xmlOut = `<trajectorys xmlns="${ns}" version="${version}"><trajectory uidWell="W-MOCK-01" uidWellbore="WB-01" uid="TRJ-01"><name>Survey MWD DEMO</name><trajectoryStation uid="S1"><md uom="ft">0</md><tvd uom="ft">0</tvd><incl uom="dega">0</incl><azi uom="dega">0</azi></trajectoryStation><trajectoryStation uid="S2"><md uom="ft">3500</md><tvd uom="ft">3480</tvd><incl uom="dega">12.5</incl><azi uom="dega">118</azi></trajectoryStation><trajectoryStation uid="S3"><md uom="ft">6500</md><tvd uom="ft">6120</tvd><incl uom="dega">34.2</incl><azi uom="dega">124</azi></trajectoryStation></trajectory></trajectorys>`;
        } else if (wmlType === 'formationMarker') {
          xmlOut = `<formationMarkers xmlns="${ns}" version="${version}"><formationMarker uidWell="W-MOCK-01" uidWellbore="WB-01" uid="FM-01"><name>Arena Base DEMO</name><mdTopSample uom="ft">4200</mdTopSample><tvdTopSample uom="ft">4090</tvdTopSample></formationMarker></formationMarkers>`;
        } else if (wmlType === 'wbGeometry') {
          xmlOut = `<wbGeometrys xmlns="${ns}" version="${version}"><wbGeometry uidWell="W-MOCK-01" uidWellbore="WB-01" uid="WBG-01"><name>Geometría DEMO</name><wbGeometrySection uid="C1"><typeHoleCasing>casing</typeHoleCasing><mdBottom uom="ft">4500</mdBottom><odSection uom="in">9.625</odSection><idSection uom="in">8.681</idSection></wbGeometrySection></wbGeometry></wbGeometrys>`;
        } else if (wmlType === 'tubular') {
          xmlOut = `<tubulars xmlns="${ns}" version="${version}"><tubular uidWell="W-MOCK-01" uidWellbore="WB-01" uid="TUB-01"><name>Sarta PDC 8.5"</name><tubularComponent uid="TC1"><typeTubularComp>bit</typeTubularComp><od uom="in">8.5</od><len uom="ft">1.2</len></tubularComponent></tubular></tubulars>`;
        } else if (wmlType === 'bhaRun') {
          xmlOut = `<bhaRuns xmlns="${ns}" version="${version}"><bhaRun uidWell="W-MOCK-01" uidWellbore="WB-01" uid="BHA-01"><name>Corrida BHA #2 DEMO</name></bhaRun></bhaRuns>`;
        } else if (wmlType === 'mudLog') {
          xmlOut = `<mudLogs xmlns="${ns}" version="${version}"><mudLog uidWell="W-MOCK-01" uidWellbore="WB-01" uid="ML-01"><name>Mud Log DEMO</name></mudLog></mudLogs>`;
        } else if (wmlType === 'message') {
          xmlOut = `<messages xmlns="${ns}" version="${version}"><message uidWell="W-MOCK-01" uidWellbore="WB-01" uid="MSG-01"><name>Inicio perforación DEMO</name><messageText>Conexión completada (DEMO · DATOS SINTÉTICOS)</messageText></message></messages>`;
        }

        res.writeHead(200, { 'Content-Type': 'text/xml; charset=utf-8' });
        res.end(soapWrap(`<WMLS_GetFromStoreResponse><Result>${resultCode}</Result><XMLout>${xmlEscape(xmlOut)}</XMLout><SuppMsgOut>OK</SuppMsgOut></WMLS_GetFromStoreResponse>`));
        return;
      }

      res.writeHead(400, { 'Content-Type': 'text/xml; charset=utf-8' });
      res.end(soapWrap('<Fault><faultstring>Unknown SOAP action</faultstring></Fault>'));
    });
  };

  return {
    requestsLog,
    grow(n = 2) {
      for (let i = 0; i < n; i++) {
        baseMd += 10;
        baseEpoch += 2000;
        pushSample(baseMd, new Date(baseEpoch).toISOString());
      }
      return baseMd;
    },
    triggerReindex() {
      reindexOnce = true;
    },
    start(port = 0) {
      return new Promise((resolve) => {
        server = http.createServer(handler);
        server.listen(port, '127.0.0.1', () => {
          const addr = server.address();
          resolve({ port: addr.port, url: `http://127.0.0.1:${addr.port}/witsml/store` });
        });
      });
    },
    stop() {
      return server ? new Promise((r) => server.close(r)) : Promise.resolve();
    },
  };
}

if (require.main === module) {
  const port = Number(process.env.WITSML_MOCK_PORT) || 14080;
  const version = process.env.WITSML_MOCK_VERSION || '1.4.1.1';
  const mock = createWitsmlMock({ version });
  mock.start(port).then((info) => {
    process.stdout.write(`WITSML Mock (${version}) escuchando en ${info.url} (DEMO · DATOS SINTÉTICOS)\n`);
    const t = setInterval(() => mock.grow(1), 2000);
    process.on('SIGINT', () => { clearInterval(t); mock.stop().then(() => process.exit(0)); });
  });
}

module.exports = { createWitsmlMock };
