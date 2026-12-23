import {
  DepthRecord,
  DrillingParams,
  EngineeringAlert,
  ImportedWellDataset,
  ScenarioId,
  ScenarioKPIs,
  SCENARIOS,
} from '../types/drilling';

export function filterByMdRange(
  records: DepthRecord[],
  mdStart: number,
  mdEnd: number
): DepthRecord[] {
  const minMd = Math.min(mdStart, mdEnd);
  const maxMd = Math.max(mdStart, mdEnd);
  return records.filter((r) => r.md >= minMd && r.md <= maxMd);
}

export function interpolateRecordAtMd(records: DepthRecord[], targetMd: number): DepthRecord | null {
  if (records.length === 0) return null;
  if (targetMd <= records[0].md) return records[0];
  if (targetMd >= records[records.length - 1].md) return records[records.length - 1];

  let closest = records[0];
  let minDiff = Math.abs(records[0].md - targetMd);
  for (let i = 1; i < records.length; i++) {
    const diff = Math.abs(records[i].md - targetMd);
    if (diff < minDiff) {
      minDiff = diff;
      closest = records[i];
    }
  }
  return closest;
}

export function computeScenarioKPIs(
  scenarioId: ScenarioId,
  records: DepthRecord[]
): ScenarioKPIs {
  if (records.length === 0) {
    return {
      scenarioId,
      avgRop: 0,
      maxRop: 0,
      minRop: 0,
      maxTorque: 0,
      avgTorque: 0,
      maxHookLoadPuw: 0,
      maxPuwSowDiff: 0,
      avgMsePsi: 0,
      bestEfficiencyInterval: { startMd: 0, endMd: 0, avgRop: 0, avgMse: 0 },
      highestResistanceInterval: { startMd: 0, endMd: 0, maxDragKlbf: 0, torqueSlope: 0 },
    };
  }

  let sumRop = 0;
  let maxRop = -Infinity;
  let minRop = Infinity;
  let sumTorque = 0;
  let maxTorque = -Infinity;
  let maxHookLoadPuw = -Infinity;
  let maxPuwSowDiff = -Infinity;
  let sumMse = 0;

  for (const r of records) {
    sumRop += r.rop;
    if (r.rop > maxRop) maxRop = r.rop;
    if (r.rop < minRop) minRop = r.rop;
    sumTorque += r.torque;
    if (r.torque > maxTorque) maxTorque = r.torque;
    if (r.hookLoadPUW > maxHookLoadPuw) maxHookLoadPuw = r.hookLoadPUW;
    const diff = r.hookLoadPUW - r.hookLoadSOW;
    if (diff > maxPuwSowDiff) maxPuwSowDiff = diff;
    sumMse += r.mse;
  }

  // Sliding 500-ft window (~5 samples) for Best Drilling Efficiency (highest ROP/MSE ratio)
  const winSize = Math.min(5, records.length);
  let bestScore = -Infinity;
  let bestInterval = {
    startMd: records[0].md,
    endMd: records[winSize - 1].md,
    avgRop: records[0].rop,
    avgMse: records[0].mse,
  };

  let worstDragScore = -Infinity;
  let worstInterval = {
    startMd: records[0].md,
    endMd: records[winSize - 1].md,
    maxDragKlbf: 0,
    torqueSlope: 0,
  };

  for (let i = 0; i <= records.length - winSize; i++) {
    const slice = records.slice(i, i + winSize);
    const wAvgRop = slice.reduce((acc, s) => acc + s.rop, 0) / winSize;
    const wAvgMse = slice.reduce((acc, s) => acc + s.mse, 0) / winSize;
    const effScore = wAvgRop / Math.max(1000, wAvgMse);
    if (effScore > bestScore) {
      bestScore = effScore;
      bestInterval = {
        startMd: slice[0].md,
        endMd: slice[winSize - 1].md,
        avgRop: Number(wAvgRop.toFixed(1)),
        avgMse: Number(wAvgMse.toFixed(0)),
      };
    }

    const dMd = Math.max(100, slice[winSize - 1].md - slice[0].md);
    const torqueSlope = ((slice[winSize - 1].torque - slice[0].torque) / dMd) * 1000; // klbf-ft / 1000 ft
    const maxDrag = Math.max(...slice.map((s) => s.hookLoadPUW - s.hookLoadSOW));
    const resScore = maxDrag * 0.4 + torqueSlope * 18;
    if (resScore > worstDragScore) {
      worstDragScore = resScore;
      worstInterval = {
        startMd: slice[0].md,
        endMd: slice[winSize - 1].md,
        maxDragKlbf: Number(maxDrag.toFixed(1)),
        torqueSlope: Number(torqueSlope.toFixed(2)),
      };
    }
  }

  return {
    scenarioId,
    avgRop: Number((sumRop / records.length).toFixed(1)),
    maxRop: Number(maxRop.toFixed(1)),
    minRop: Number(minRop.toFixed(1)),
    maxTorque: Number(maxTorque.toFixed(2)),
    avgTorque: Number((sumTorque / records.length).toFixed(2)),
    maxHookLoadPuw: Number(maxHookLoadPuw.toFixed(1)),
    maxPuwSowDiff: Number(maxPuwSowDiff.toFixed(1)),
    avgMsePsi: Number((sumMse / records.length).toFixed(0)),
    bestEfficiencyInterval: bestInterval,
    highestResistanceInterval: worstInterval,
  };
}

/**
 * Generates structured engineering alerts distinguishing:
 *  - OBSERVACIÓN DE DATOS
 *  - DESVIACIÓN DEL MODELO
 *  - INTERPRETACIÓN DE INGENIERÍA
 * Strictly avoids diagnosing stuck pipe solely from a single torque or hook load spike.
 */
export function generateEngineeringAlerts(
  scenarios: Record<ScenarioId, DepthRecord[]>,
  params: DrillingParams,
  measuredDataset?: ImportedWellDataset | null
): EngineeringAlert[] {
  const alerts: EngineeringAlert[] = [];
  const scenarioOrder: ScenarioId[] = ['B_TIPO_J', 'E_ERD', 'F_ALTA_DLS'];

  for (const scId of scenarioOrder) {
    const scMeta = SCENARIOS[scId];
    const data = filterByMdRange(scenarios[scId], params.mdStart, params.mdEnd);
    if (data.length < 4) continue;

    // 1. ROP Abrupt Drop Detection (> 42% drop within 300 ft)
    let sharpestDrop = { pct: 0, startMd: 0, endMd: 0, fromRop: 0, toRop: 0 };
    for (let i = 2; i < data.length; i++) {
      const prev = data[i - 2];
      const curr = data[i];
      if (prev.rop > 25) {
        const dropPct = ((prev.rop - curr.rop) / prev.rop) * 100;
        if (dropPct > sharpestDrop.pct) {
          sharpestDrop = {
            pct: dropPct,
            startMd: prev.md,
            endMd: curr.md,
            fromRop: prev.rop,
            toRop: curr.rop,
          };
        }
      }
    }
    if (sharpestDrop.pct >= 42) {
      alerts.push({
        id: `${scId}-rop-drop`,
        scenarioId: scId,
        scenarioLabel: scMeta.name,
        variable: 'ROP',
        category: 'OBSERVACIÓN DE DATOS',
        severity: sharpestDrop.pct > 55 ? 'critical' : 'warning',
        mdRange: `${sharpestDrop.startMd.toLocaleString()}–${sharpestDrop.endMd.toLocaleString()} ft`,
        title: `Caída abrupta de ROP (−${sharpestDrop.pct.toFixed(0)}%)`,
        detail: `ROP desciende de ${sharpestDrop.fromRop.toFixed(1)} a ${sharpestDrop.toRop.toFixed(
          1
        )} ft/h. Puede corresponder a transición litológica a capa más dura o reducción de transferencia de WOB.`,
      });
    }

    // 2. ROP Volatility / Instability check (std dev of point-to-point delta)
    let sumAbsDiff = 0;
    for (let i = 1; i < data.length; i++) {
      sumAbsDiff += Math.abs(data[i].rop - data[i - 1].rop);
    }
    const meanDelta = sumAbsDiff / (data.length - 1);
    if (meanDelta > 5.2) {
      alerts.push({
        id: `${scId}-rop-instability`,
        scenarioId: scId,
        scenarioLabel: scMeta.name,
        variable: 'ROP',
        category: 'INTERPRETACIÓN DE INGENIERÍA',
        severity: 'warning',
        mdRange: `${data[0].md.toLocaleString()}–${data[data.length - 1].md.toLocaleString()} ft`,
        title: 'Inestabilidad operacional de ROP / posible stick-slip',
        detail: `Variación media paso-a-paso de ${meanDelta.toFixed(
          1
        )} ft/h sugiere fluctuaciones de transferencia axial o alternancia de deslizamiento/rotación en zona direccional.`,
      });
    }

    // 3. MSE vs UCS Model Deviation
    const highMsePoints = data.filter((r) => r.mse > r.ucs * 4.2 && r.md > 1800);
    if (highMsePoints.length > 3) {
      const peakMse = highMsePoints.reduce((a, b) => (b.mse > a.mse ? b : a));
      alerts.push({
        id: `${scId}-mse-dev`,
        scenarioId: scId,
        scenarioLabel: scMeta.name,
        variable: 'MSE / T&D',
        category: 'DESVIACIÓN DEL MODELO',
        severity: 'warning',
        mdRange: `~${peakMse.md.toLocaleString()} ft`,
        title: 'Energía Mecánica Específica (MSE) elevada respecto a UCS',
        detail: `MSE alcanza ${peakMse.mse.toLocaleString()} psi frente a UCS estimada de ${peakMse.ucs.toLocaleString()} psi en ${peakMse.formation}. Revisar eficiencia de limpieza de hoyo, embolamiento de barrena o disipación por fricción.`,
      });
    }

    // 4. Torque Steep Gradient / Elevated Surface Torque
    const last = data[data.length - 1];
    let maxTorqueSlope = { slope: 0, md: 0 };
    for (let i = 3; i < data.length; i++) {
      const slope = ((data[i].torque - data[i - 3].torque) / (data[i].md - data[i - 3].md)) * 1000;
      if (slope > maxTorqueSlope.slope) {
        maxTorqueSlope = { slope, md: data[i].md };
      }
    }
    if (last.torque >= 25 || maxTorqueSlope.slope >= 4.2) {
      alerts.push({
        id: `${scId}-torque-high`,
        scenarioId: scId,
        scenarioLabel: scMeta.name,
        variable: 'Torque',
        category: last.torque >= 28 ? 'INTERPRETACIÓN DE INGENIERÍA' : 'OBSERVACIÓN DE DATOS',
        severity: last.torque >= 28 ? 'critical' : 'warning',
        mdRange: `${Math.max(0, maxTorqueSlope.md - 300).toLocaleString()}–${last.md.toLocaleString()} ft`,
        title: `Acumulación progresiva de torque superficial (máx. ${last.torque.toFixed(1)} klbf·ft)`,
        detail: `Gradiente máximo de ${maxTorqueSlope.slope.toFixed(
          2
        )} klbf·ft/1,000 ft cerca de ${maxTorqueSlope.md.toLocaleString()} ft. Asociado a incremento de fuerza normal por DLS/inclinación; requiere monitoreo conjunto con presión de bomba y arrastre antes de inferir restricción mecánica.`,
      });
    }

    // 5. Hook Load PUW-SOW Abnormal Spread / Tight Hole Tendency
    const maxSpreadRec = data.reduce((a, b) =>
      b.hookLoadPUW - b.hookLoadSOW > a.hookLoadPUW - a.hookLoadSOW ? b : a
    );
    const maxSpread = maxSpreadRec.hookLoadPUW - maxSpreadRec.hookLoadSOW;
    if (maxSpread > 150) {
      alerts.push({
        id: `${scId}-hl-spread`,
        scenarioId: scId,
        scenarioLabel: scMeta.name,
        variable: 'Hook Load',
        category: 'INTERPRETACIÓN DE INGENIERÍA',
        severity: maxSpread > 220 ? 'critical' : 'warning',
        mdRange: `~${maxSpreadRec.md.toLocaleString()} ft`,
        title: `Diferencial PUW–SOW elevado (${maxSpread.toFixed(1)} klbf)`,
        detail: `PUW=${maxSpreadRec.hookLoadPUW.toFixed(1)} klbf vs SOW=${maxSpreadRec.hookLoadSOW.toFixed(
          1
        )} klbf. Indica alta fricción axial acumulada o posible tendencia de Tight Hole / dogleg; verificar evolución en múltiples viajes y limpieza anular (no diagnosticar pega únicamente por una lectura aislada).`,
      });
    }
  }

  // 6. Comparative scenario divergence alert
  const jData = filterByMdRange(scenarios.B_TIPO_J, params.mdStart, params.mdEnd);
  const fData = filterByMdRange(scenarios.F_ALTA_DLS, params.mdStart, params.mdEnd);
  if (jData.length > 0 && fData.length > 0) {
    const jEnd = jData[jData.length - 1];
    const fEnd = fData[fData.length - 1];
    const torqueDelta = fEnd.torque - jEnd.torque;
    alerts.push({
      id: 'comp-torque-divergence',
      scenarioId: 'COMPARATIVO',
      scenarioLabel: 'F Alta DLS vs B Tipo J',
      variable: 'Torque',
      category: 'DESVIACIÓN DEL MODELO',
      severity: torqueDelta > 10 ? 'warning' : 'info',
      mdRange: `${fEnd.md.toLocaleString()} ft`,
      title: `Penalización de torque por alta DLS: +${torqueDelta.toFixed(2)} klbf·ft`,
      detail: `A ${fEnd.md.toLocaleString()} ft, el escenario F Alta DLS registra ${fEnd.torque.toFixed(
        2
      )} klbf·ft frente a ${jEnd.torque.toFixed(
        2
      )} klbf·ft en B Tipo J debido a fuerzas laterales capstan en curvas severas.`,
    });
  }

  // 7. Measured vs Modeled Comparison Alert (if user imported real CSV/Excel data)
  if (measuredDataset && measuredDataset.records.length > 0) {
    let maxTqResid = 0;
    let maxTqMd = 0;
    const baseData = scenarios.B_TIPO_J;
    for (const mRec of measuredDataset.records) {
      const modelRec = interpolateRecordAtMd(baseData, mRec.md);
      if (modelRec) {
        const diff = Math.abs(mRec.torque - modelRec.torque);
        if (diff > maxTqResid) {
          maxTqResid = diff;
          maxTqMd = mRec.md;
        }
      }
    }
    if (maxTqResid > 2.5) {
      alerts.push({
        id: 'measured-vs-model-torque',
        scenarioId: 'COMPARATIVO',
        scenarioLabel: measuredDataset.name,
        variable: 'Torque',
        category: 'DESVIACIÓN DEL MODELO',
        severity: maxTqResid > 5 ? 'critical' : 'warning',
        mdRange: `~${maxTqMd.toLocaleString()} ft`,
        title: `Discrepancia entre torque medido (${measuredDataset.name}) y modelo teórico`,
        detail: `Diferencia máxima de ${maxTqResid.toFixed(
          2
        )} klbf·ft a ${maxTqMd.toLocaleString()} ft. Sugiere recalibrar el coeficiente de fricción en hueco abierto (μ_OH) o evaluar acumulación de recortes.`,
      });
    }
  }

  return alerts;
}

/**
 * Generates realistic synthetic offset / historical neighbor well datasets
 * for comparative well benchmarking.
 */
export function buildOffsetWellPresets(baseScenario: DepthRecord[]): ImportedWellDataset[] {
  const neighborHistorical: DepthRecord[] = baseScenario.map((r, idx) => {
    const shift = Math.sin(idx * 0.28) * 3.2;
    return {
      ...r,
      rop: Number(Math.max(7, r.rop * 0.88 + shift).toFixed(2)),
      torque: Number((r.torque * 1.12 + 0.35).toFixed(3)),
      hookLoadPUW: Number((r.hookLoadPUW * 1.04).toFixed(2)),
      hookLoadROT: Number((r.hookLoadROT * 1.01).toFixed(2)),
      hookLoadSOW: Number((r.hookLoadSOW * 0.96).toFixed(2)),
      isSimulated: true,
    };
  });

  const neighborOptimized: DepthRecord[] = baseScenario.map((r, idx) => {
    const shift = Math.cos(idx * 0.22) * 2.6;
    return {
      ...r,
      rop: Number(Math.max(9, r.rop * 1.09 + shift).toFixed(2)),
      torque: Number((r.torque * 0.93).toFixed(3)),
      hookLoadPUW: Number((r.hookLoadPUW * 0.97).toFixed(2)),
      hookLoadROT: Number((r.hookLoadROT * 0.99).toFixed(2)),
      hookLoadSOW: Number((r.hookLoadSOW * 1.03).toFixed(2)),
      isSimulated: true,
    };
  });

  return [
    {
      id: 'offset-hist-a12',
      name: 'Pozo Histórico A-12 (Referencia Campo)',
      wellType: 'Pozo Histórico',
      color: '#0f766e',
      records: neighborHistorical,
    },
    {
      id: 'offset-vecino-c04',
      name: 'Pozo Vecino C-04 (Mejor Práctica)',
      wellType: 'Pozo Vecino',
      color: '#be123c',
      records: neighborOptimized,
    },
  ];
}
