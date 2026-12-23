import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  ChartOrientation,
  DepthRecord,
  DrillingParams,
  EngineeringAlert,
  ImportedWellDataset,
  ScenarioId,
  ScenarioKPIs,
  SCENARIOS,
} from '../types/drilling';

/**
 * Parses an uploaded CSV or Excel (.xlsx/.xls) file into standardized DepthRecord rows.
 * Supports flexible column header matching for MD, TVD, ROP, WOB, RPM, Torque,
 * Hook Load PUW/ROT/SOW, Inclination, Azimuth, DLS, MW.
 */
export async function parseWellDataFile(file: File): Promise<ImportedWellDataset> {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array' });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    throw new Error('El archivo no contiene hojas de datos válidas.');
  }
  const sheet = workbook.Sheets[firstSheetName];
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });

  if (!rows || rows.length === 0) {
    throw new Error('La hoja seleccionada está vacía.');
  }

  const normalizeKey = (k: string) =>
    k
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]/g, '');

  const getNum = (row: Record<string, unknown>, candidates: string[], fallback = 0): number => {
    const keys = Object.keys(row);
    for (const cand of candidates) {
      const match = keys.find((k) => normalizeKey(k) === cand || normalizeKey(k).includes(cand));
      if (match !== undefined) {
        const val = Number(String(row[match]).replace(',', '.'));
        if (!Number.isNaN(val)) return val;
      }
    }
    return fallback;
  };

  const records: DepthRecord[] = [];
  for (const row of rows) {
    const md = getNum(row, ['md', 'measureddepth', 'profundidadmedida', 'depth'], NaN);
    if (Number.isNaN(md)) continue;

    const rop = getNum(row, ['rop', 'rateofpenetration', 'tasadepenetracion'], 25);
    const wob = getNum(row, ['wob', 'weightonbit', 'pesosobrebarrena'], 20);
    const rpm = getNum(row, ['rpm', 'rotaryspeed'], 110);
    const torque = getNum(row, ['torque', 'surfacetorque', 'torquesup', 'torquesuperficial'], 12);
    const hookLoadROT = getNum(
      row,
      ['hookloadrot', 'hlrot', 'rot', 'rotatingweight', 'hookload'],
      120
    );
    const hookLoadPUW = getNum(
      row,
      ['hookloadpuw', 'hlpuw', 'puw', 'pickupweight'],
      hookLoadROT * 1.18
    );
    const hookLoadSOW = getNum(
      row,
      ['hookloadsow', 'hlsow', 'sow', 'slackoffweight'],
      hookLoadROT * 0.84
    );
    const tvd = getNum(row, ['tvd', 'trueverticaldepth'], md * 0.92);
    const inclination = getNum(row, ['inclination', 'inc', 'inclinacion'], 15);
    const azimuth = getNum(row, ['azimuth', 'azm', 'azimut'], 45);
    const dls = getNum(row, ['dls', 'dogleg', 'doglegseverity'], 1.2);
    const mw = getNum(row, ['mw', 'mudweight', 'pesolodo'], 11.2);
    const bf = 1 - mw / 65.5;

    records.push({
      md,
      tvd,
      rop,
      wob,
      rpm,
      torque,
      bitTorque: torque * 120,
      hookLoadPUW,
      hookLoadROT,
      hookLoadSOW,
      inclination,
      azimuth,
      dls,
      mw,
      mse: Math.round((wob * 1000) / 56.7 + (120 * Math.PI * rpm * (torque * 120)) / (56.7 * Math.max(1, rop))),
      doc: Number((rop / (5 * Math.max(1, rpm))).toFixed(4)),
      ucs: 7500,
      formation: 'Datos Importados',
      bf: Number(bf.toFixed(4)),
      isSimulated: false,
    });
  }

  if (records.length === 0) {
    throw new Error(
      'No se encontraron filas válidas con columna MD. Verifique el encabezado (MD, TVD, ROP, WOB, RPM, Torque, Hook Load PUW, Hook Load ROT, Hook Load SOW, Inclination, Azimuth, DLS, MW).'
    );
  }

  records.sort((a, b) => a.md - b.md);

  return {
    id: `imported-${Date.now()}`,
    name: file.name.replace(/\.(csv|xlsx|xls)$/i, ''),
    wellType: 'Datos Medidos (CSV/Excel)',
    color: '#059669',
    records,
  };
}

/**
 * Exports all three scenarios to a clean CSV file.
 */
export function exportScenariosToCsv(
  scenarios: Record<ScenarioId, DepthRecord[]>,
  mdStart: number,
  mdEnd: number
): void {
  const headers = [
    'Escenario',
    'Origen',
    'MD_ft',
    'TVD_ft',
    'ROP_fthr',
    'WOB_klbf',
    'RPM',
    'Torque_klbfft',
    'HookLoad_PUW_klbf',
    'HookLoad_ROT_klbf',
    'HookLoad_SOW_klbf',
    'Inclination_deg',
    'Azimuth_deg',
    'DLS_deg100ft',
    'MW_ppg',
    'MSE_psi',
    'DOC_inrev',
    'Formacion',
  ];

  const lines = [headers.join(',')];
  (['B_TIPO_J', 'E_ERD', 'F_ALTA_DLS'] as ScenarioId[]).forEach((scId) => {
    const rows = scenarios[scId].filter((r) => r.md >= mdStart && r.md <= mdEnd);
    for (const r of rows) {
      lines.push(
        [
          `"${SCENARIOS[scId].name}"`,
          r.isSimulated ? '"Simulado"' : '"Medido"',
          r.md,
          r.tvd,
          r.rop,
          r.wob,
          r.rpm,
          r.torque,
          r.hookLoadPUW,
          r.hookLoadROT,
          r.hookLoadSOW,
          r.inclination,
          r.azimuth,
          r.dls,
          r.mw,
          r.mse,
          r.doc,
          `"${r.formation}"`,
        ].join(',')
      );
    }
  });

  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `Drilling_ROPlog_Mechanics_${mdStart}-${mdEnd}ft.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

/**
 * Exports all three scenarios + KPI summary into a multi-sheet Excel (.xlsx) workbook.
 */
export function exportScenariosToExcel(
  scenarios: Record<ScenarioId, DepthRecord[]>,
  kpis: ScenarioKPIs[],
  mdStart: number,
  mdEnd: number
): void {
  const wb = XLSX.utils.book_new();

  const kpiRows = kpis.map((k) => ({
    Escenario: SCENARIOS[k.scenarioId].name,
    'ROP Promedio (ft/h)': k.avgRop,
    'ROP Máximo (ft/h)': k.maxRop,
    'ROP Mínimo (ft/h)': k.minRop,
    'Torque Máximo (klbf·ft)': k.maxTorque,
    'Torque Promedio (klbf·ft)': k.avgTorque,
    'Hook Load PUW Máx (klbf)': k.maxHookLoadPuw,
    'Diferencial Máx PUW-SOW (klbf)': k.maxPuwSowDiff,
    'MSE Promedio (psi)': k.avgMsePsi,
    'Intervalo Mayor Eficiencia (ft)': `${k.bestEfficiencyInterval.startMd}-${k.bestEfficiencyInterval.endMd}`,
    'Intervalo Mayor Resistencia (ft)': `${k.highestResistanceInterval.startMd}-${k.highestResistanceInterval.endMd}`,
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(kpiRows), 'Resumen KPI');

  (['B_TIPO_J', 'E_ERD', 'F_ALTA_DLS'] as ScenarioId[]).forEach((scId) => {
    const rows = scenarios[scId]
      .filter((r) => r.md >= mdStart && r.md <= mdEnd)
      .map((r) => ({
        MD: r.md,
        TVD: r.tvd,
        ROP: r.rop,
        WOB: r.wob,
        RPM: r.rpm,
        Torque: r.torque,
        'Hook Load PUW': r.hookLoadPUW,
        'Hook Load ROT': r.hookLoadROT,
        'Hook Load SOW': r.hookLoadSOW,
        Inclination: r.inclination,
        Azimuth: r.azimuth,
        DLS: r.dls,
        MW: r.mw,
        MSE: r.mse,
        DOC: r.doc,
        Origen: r.isSimulated ? 'Simulación Sintética' : 'Medido',
      }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), SCENARIOS[scId].shortName);
  });

  XLSX.writeFile(wb, `Drilling_ROPlog_Analisis_${mdStart}-${mdEnd}ft.xlsx`);
}

/**
 * Generates a downloadable technical engineering PDF report containing:
 * - Company & Module Header
 * - Simulation Assumptions & Input Parameters
 * - Captured High-Res PNGs of the 3 Synchronized Charts
 * - KPI Summary Table
 * - Engineering Alerts Summary
 */
export async function exportTechnicalPdfReport(options: {
  params: DrillingParams;
  kpis: ScenarioKPIs[];
  alerts: EngineeringAlert[];
  chartImages: { rop?: string; torque?: string; hookLoad?: string };
  buoyancyFactor: number;
  chartOrientation?: ChartOrientation;
}): Promise<void> {
  const {
    params,
    kpis,
    alerts,
    chartImages,
    buoyancyFactor,
    chartOrientation = 'horizontal',
  } = options;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'letter' });

  // Page 1: Header & Parameters & Synchronized Charts
  doc.setFillColor(11, 46, 89);
  doc.rect(0, 0, 216, 22, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(13);
  doc.text('DRILLING MECHANICS — ROP, TORQUE & HOOK LOAD ANALYSIS', 12, 10);
  doc.setFontSize(9);
  doc.text(
    `Drilling ROPlog c.a.  |  Reporte Técnico de Simulación Sintética (MSE & Torque & Drag Segmentado)  |  ${new Date().toLocaleDateString('es-VE')}`,
    12,
    17
  );

  doc.setTextColor(15, 23, 42);
  doc.setFontSize(9);
  doc.text(
    `Intervalo MD: ${params.mdStart}–${params.mdEnd} ft  |  WOB: ${params.wobKlbf} klbf  |  RPM: ${params.rpm}  |  MW: ${params.mwPpg} ppg (BF=${buoyancyFactor})  |  μ_OH: ${params.muOpenHole}  |  μ_CH: ${params.muCasedHole}  |  BHA: ${params.bhaConfig.toUpperCase()}`,
    12,
    29
  );

  if (chartOrientation === 'vertical') {
    const colW = 62;
    const colH = 112;
    const yStart = 36;
    if (chartImages.rop) doc.addImage(chartImages.rop, 'PNG', 12, yStart, colW, colH);
    if (chartImages.torque) doc.addImage(chartImages.torque, 'PNG', 77, yStart, colW, colH);
    if (chartImages.hookLoad) doc.addImage(chartImages.hookLoad, 'PNG', 142, yStart, colW, colH);
  } else {
    let yPos = 33;
    const imgW = 192;
    const imgH = 54;

    if (chartImages.rop) {
      doc.addImage(chartImages.rop, 'PNG', 12, yPos, imgW, imgH);
      yPos += imgH + 3;
    }
    if (chartImages.torque) {
      doc.addImage(chartImages.torque, 'PNG', 12, yPos, imgW, imgH);
      yPos += imgH + 3;
    }
    if (chartImages.hookLoad) {
      doc.addImage(chartImages.hookLoad, 'PNG', 12, yPos, imgW, imgH);
      yPos += imgH + 4;
    }
  }

  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text(
    'Nota técnica: Curvas generadas mediante simulación sintética (modelo MSE + Torque & Drag Johancsik segmentado), no representan mediciones reales de pozo salvo importación explícita.',
    12,
    268
  );

  // Page 2: KPIs, Model Assumptions & Engineering Alerts
  doc.addPage();
  doc.setTextColor(11, 46, 89);
  doc.setFontSize(11);
  doc.text('1. Indicadores Clave de Desempeño (KPI) por Escenario', 12, 16);

  autoTable(doc, {
    startY: 20,
    head: [
      [
        'Escenario',
        'ROP Prom/Máx/Mín (ft/h)',
        'Torque Prom/Máx (klbf·ft)',
        'HL PUW Máx (klbf)',
        'Δ PUW-SOW Máx (klbf)',
        'MSE Prom (psi)',
      ],
    ],
    body: kpis.map((k) => [
      SCENARIOS[k.scenarioId].name,
      `${k.avgRop} / ${k.maxRop} / ${k.minRop}`,
      `${k.avgTorque} / ${k.maxTorque}`,
      `${k.maxHookLoadPuw}`,
      `${k.maxPuwSowDiff}`,
      `${k.avgMsePsi.toLocaleString()}`,
    ]),
    styles: { fontSize: 8.5, cellPadding: 2.5 },
    headStyles: { fillColor: [11, 46, 89] },
  });

  const afterKpiY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 8;
  doc.setTextColor(11, 46, 89);
  doc.setFontSize(11);
  doc.text('2. Alertas de Ingeniería y Diagnóstico Segmentado', 12, afterKpiY);

  autoTable(doc, {
    startY: afterKpiY + 4,
    head: [['Escenario', 'Categoría', 'MD', 'Observación / Interpretación']],
    body: alerts.slice(0, 14).map((a) => [
      a.scenarioLabel,
      a.category,
      a.mdRange,
      `${a.title}: ${a.detail}`,
    ]),
    styles: { fontSize: 7.8, cellPadding: 2.2 },
    headStyles: { fillColor: [30, 41, 59] },
    columnStyles: { 0: { cellWidth: 28 }, 1: { cellWidth: 36 }, 2: { cellWidth: 26 } },
  });

  const afterAlertsY =
    (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 8;
  if (afterAlertsY < 245) {
    doc.setTextColor(11, 46, 89);
    doc.setFontSize(10);
    doc.text('3. Supuestos del Modelo Matemático (MSE & Torque & Drag)', 12, afterAlertsY);
    doc.setTextColor(51, 65, 85);
    doc.setFontSize(8);
    const assumptions = [
      '• Flotabilidad: BF = 1 - (MW / 65.5), con MW en ppg. Peso flotado Wf = W_aire × BF por segmento de 100 ft.',
      '• Energía Mecánica Específica: MSE = (WOB/A) + (120 × π × RPM × T_barrena) / (A × ROP) en psi.',
      '• Torque & Drag (Johancsik Soft-String): Integración fondo-superficie considerando inclinación, azimut, DLS, hueco revestido vs hueco abierto.',
      '• Condiciones operacionales de Hook Load: PUW (tensión + fricción axial), ROT (fricción axial ≈ 0), SOW (tensión - fricción axial).',
    ];
    assumptions.forEach((line, idx) => {
      doc.text(line, 12, afterAlertsY + 6 + idx * 5);
    });
  }

  doc.save(`Drilling_ROPlog_Reporte_Tecnico_${params.mdStart}-${params.mdEnd}ft.pdf`);
}
