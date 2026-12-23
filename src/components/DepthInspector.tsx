import React from 'react';
import { Lock, Unlock } from 'lucide-react';
import { interpolateRecordAtMd } from '../engine/analytics';
import { DepthRecord, ScenarioId, ScenarioKPIs, SCENARIOS } from '../types/drilling';

interface DepthInspectorProps {
  scenarios: Record<ScenarioId, DepthRecord[]>;
  activeMd: number;
  isCursorLocked: boolean;
  mdStart: number;
  mdEnd: number;
  onChangeMd: (md: number) => void;
  onToggleLock: () => void;
  kpis: ScenarioKPIs[];
}

const SCENARIO_ORDER: ScenarioId[] = ['B_TIPO_J', 'E_ERD', 'F_ALTA_DLS'];

export const DepthInspector: React.FC<DepthInspectorProps> = ({
  scenarios,
  activeMd,
  isCursorLocked,
  mdStart,
  mdEnd,
  onChangeMd,
  onToggleLock,
  kpis,
}) => {
  const bRec = interpolateRecordAtMd(scenarios.B_TIPO_J, activeMd);
  const eRec = interpolateRecordAtMd(scenarios.E_ERD, activeMd);
  const fRec = interpolateRecordAtMd(scenarios.F_ALTA_DLS, activeMd);

  const recMap: Record<ScenarioId, DepthRecord | null> = {
    B_TIPO_J: bRec,
    E_ERD: eRec,
    F_ALTA_DLS: fRec,
  };

  const torqueDiffFB = fRec && bRec ? fRec.torque - bRec.torque : 0;
  const torqueDiffEB = eRec && bRec ? eRec.torque - bRec.torque : 0;
  const hlPuwDiffFB = fRec && bRec ? fRec.hookLoadPUW - bRec.hookLoadPUW : 0;
  const hlRotDiffBE = bRec && eRec ? bRec.hookLoadROT - eRec.hookLoadROT : 0;

  // Global cross-scenario KPI aggregates
  const allAvgRop = kpis.reduce((s, k) => s + k.avgRop, 0) / Math.max(1, kpis.length);
  const globalMaxRop = Math.max(...kpis.map((k) => k.maxRop));
  const globalMinRop = Math.min(...kpis.map((k) => k.minRop));
  const globalMaxTorque = Math.max(...kpis.map((k) => k.maxTorque));
  const globalAvgTorque = kpis.reduce((s, k) => s + k.avgTorque, 0) / Math.max(1, kpis.length);
  const globalMaxHl = Math.max(...kpis.map((k) => k.maxHookLoadPuw));
  const globalMaxSpread = Math.max(...kpis.map((k) => k.maxPuwSowDiff));
  const torqueScenarioSpread =
    Math.max(...kpis.map((k) => k.maxTorque)) - Math.min(...kpis.map((k) => k.maxTorque));

  const bestEfficiency = kpis.reduce((best, curr) =>
    curr.bestEfficiencyInterval.avgRop / Math.max(1, curr.bestEfficiencyInterval.avgMse) >
    best.bestEfficiencyInterval.avgRop / Math.max(1, best.bestEfficiencyInterval.avgMse)
      ? curr
      : best
  );

  const highestResistance = kpis.reduce((worst, curr) =>
    curr.highestResistanceInterval.maxDragKlbf > worst.highestResistanceInterval.maxDragKlbf
      ? curr
      : worst
  );

  return (
    <div className="space-y-4">
      {/* Dynamic Depth Cursor Numerical Panel */}
      <div className="bg-white border border-slate-200 rounded-md p-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-bold text-[#0b2e59]">
                Análisis Dinámico por Profundidad (Cursor Sincronizado)
              </h3>
              <span className="text-xs text-slate-500">
                {bRec?.formation ?? ''}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Mueva el cursor sobre cualquiera de los 3 gráficos o haga clic para fijar la profundidad.
            </p>
          </div>

          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-600 font-medium">MD:</span>
              <input
                type="range"
                min={Math.max(150, mdStart)}
                max={mdEnd}
                step={100}
                value={activeMd}
                onChange={(e) => onChangeMd(Number(e.target.value))}
                className="w-36 eng-slider"
              />
              <span className="font-mono-tabular text-sm font-bold text-[#0b2e59] min-w-[78px] text-right">
                {activeMd.toLocaleString()} ft
              </span>
            </div>

            <button
              type="button"
              onClick={onToggleLock}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isCursorLocked
                  ? 'bg-[#0b2e59] text-white border-[#0b2e59]'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
            >
              {isCursorLocked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
              {isCursorLocked ? 'Cursor Fijo' : 'Fijar MD'}
            </button>
          </div>
        </div>

        {/* Comparison Table at Cursor MD */}
        <div className="overflow-x-auto pt-3">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 text-left">
                <th className="py-1.5 pr-3 font-semibold">Escenario</th>
                <th className="py-1.5 px-2 font-semibold text-right">TVD (ft)</th>
                <th className="py-1.5 px-2 font-semibold text-right">Inc / DLS</th>
                <th className="py-1.5 px-2 font-semibold text-right">ROP (ft/h)</th>
                <th className="py-1.5 px-2 font-semibold text-right">Torque (klbf·ft)</th>
                <th className="py-1.5 px-2 font-semibold text-right">HL PUW (klbf)</th>
                <th className="py-1.5 px-2 font-semibold text-right">HL ROT (klbf)</th>
                <th className="py-1.5 px-2 font-semibold text-right">HL SOW (klbf)</th>
                <th className="py-1.5 pl-2 font-semibold text-right">MSE (psi)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {SCENARIO_ORDER.map((id) => {
                const r = recMap[id];
                const meta = SCENARIOS[id];
                if (!r) return null;
                return (
                  <tr key={id} className="hover:bg-slate-50">
                    <td className="py-2 pr-3 font-semibold text-slate-900 whitespace-nowrap">
                      <span className="inline-flex items-center gap-2">
                        <span
                          className="inline-block w-3 h-0.5"
                          style={{ backgroundColor: meta.color }}
                        />
                        {meta.name}
                      </span>
                    </td>
                    <td className="py-2 px-2 text-right font-mono-tabular text-slate-700">
                      {r.tvd.toLocaleString(undefined, { maximumFractionDigits: 0 })}
                    </td>
                    <td className="py-2 px-2 text-right font-mono-tabular text-slate-700">
                      {r.inclination.toFixed(1)}° / {r.dls.toFixed(2)}°
                    </td>
                    <td className="py-2 px-2 text-right font-mono-tabular font-semibold text-slate-900">
                      {r.rop.toFixed(1)}
                    </td>
                    <td className="py-2 px-2 text-right font-mono-tabular font-semibold text-slate-900">
                      {r.torque.toFixed(2)}
                    </td>
                    <td className="py-2 px-2 text-right font-mono-tabular text-slate-900">
                      {r.hookLoadPUW.toFixed(1)}
                    </td>
                    <td className="py-2 px-2 text-right font-mono-tabular text-slate-700">
                      {r.hookLoadROT.toFixed(1)}
                    </td>
                    <td className="py-2 px-2 text-right font-mono-tabular text-slate-700">
                      {r.hookLoadSOW.toFixed(1)}
                    </td>
                    <td className="py-2 pl-2 text-right font-mono-tabular text-slate-600">
                      {r.mse.toLocaleString()}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Inter-Scenario Differentials at Active MD */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 pt-3 mt-3 border-t border-slate-200 text-xs">
          <div>
            <div className="text-slate-500">Δ Torque (F Alta DLS − B Tipo J)</div>
            <div className="font-mono-tabular font-bold text-[#0b2e59] text-sm mt-0.5">
              {torqueDiffFB >= 0 ? '+' : ''}
              {torqueDiffFB.toFixed(2)} klbf·ft
            </div>
          </div>
          <div>
            <div className="text-slate-500">Δ Torque (E ERD − B Tipo J)</div>
            <div className="font-mono-tabular font-bold text-[#0b2e59] text-sm mt-0.5">
              {torqueDiffEB >= 0 ? '+' : ''}
              {torqueDiffEB.toFixed(2)} klbf·ft
            </div>
          </div>
          <div>
            <div className="text-slate-500">Δ HL PUW (F Alta DLS − B Tipo J)</div>
            <div className="font-mono-tabular font-bold text-[#0b2e59] text-sm mt-0.5">
              {hlPuwDiffFB >= 0 ? '+' : ''}
              {hlPuwDiffFB.toFixed(1)} klbf
            </div>
          </div>
          <div>
            <div className="text-slate-500">Δ HL ROT (B Tipo J − E ERD)</div>
            <div className="font-mono-tabular font-bold text-[#0b2e59] text-sm mt-0.5">
              {hlRotDiffBE >= 0 ? '+' : ''}
              {hlRotDiffBE.toFixed(1)} klbf
            </div>
          </div>
        </div>
      </div>

      {/* KPI Panel */}
      <div className="bg-white border border-slate-200 rounded-md p-4">
        <div className="flex items-center justify-between pb-3 border-b border-slate-200">
          <h3 className="text-sm font-bold text-[#0b2e59]">
            Panel de KPI — Resumen del Intervalo ({mdStart.toLocaleString()}–{mdEnd.toLocaleString()} ft)
          </h3>
          <span className="text-xs text-slate-500">
            Valores calculados sobre la simulación activa
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4 pt-3">
          <div>
            <div className="text-[11px] text-slate-500">ROP Promedio / Máx / Mín</div>
            <div className="font-mono-tabular text-base font-bold text-slate-900 mt-0.5">
              {allAvgRop.toFixed(1)}{' '}
              <span className="text-xs font-normal text-slate-500">
                ({globalMaxRop.toFixed(1)} / {globalMinRop.toFixed(1)}) ft/h
              </span>
            </div>
          </div>

          <div>
            <div className="text-[11px] text-slate-500">Torque Máximo / Promedio</div>
            <div className="font-mono-tabular text-base font-bold text-slate-900 mt-0.5">
              {globalMaxTorque.toFixed(2)}{' '}
              <span className="text-xs font-normal text-slate-500">
                / {globalAvgTorque.toFixed(2)} klbf·ft
              </span>
            </div>
          </div>

          <div>
            <div className="text-[11px] text-slate-500">Hook Load Máx · Δ PUW–SOW</div>
            <div className="font-mono-tabular text-base font-bold text-slate-900 mt-0.5">
              {globalMaxHl.toFixed(1)}{' '}
              <span className="text-xs font-normal text-slate-500">
                · Δ {globalMaxSpread.toFixed(1)} klbf
              </span>
            </div>
          </div>

          <div>
            <div className="text-[11px] text-slate-500">Mayor Eficiencia (MSE Mín.)</div>
            <div className="font-mono-tabular text-sm font-bold text-emerald-700 mt-0.5">
              {bestEfficiency.bestEfficiencyInterval.startMd.toLocaleString()}–
              {bestEfficiency.bestEfficiencyInterval.endMd.toLocaleString()} ft
            </div>
            <div className="text-[11px] text-slate-500 font-mono-tabular">
              {SCENARIOS[bestEfficiency.scenarioId].shortName} ·{' '}
              {bestEfficiency.bestEfficiencyInterval.avgRop} ft/h
            </div>
          </div>

          <div>
            <div className="text-[11px] text-slate-500">Mayor Resistencia Mecánica</div>
            <div className="font-mono-tabular text-sm font-bold text-amber-700 mt-0.5">
              {highestResistance.highestResistanceInterval.startMd.toLocaleString()}–
              {highestResistance.highestResistanceInterval.endMd.toLocaleString()} ft
            </div>
            <div className="text-[11px] text-slate-500 font-mono-tabular">
              {SCENARIOS[highestResistance.scenarioId].shortName} · ΔTq esc.{' '}
              {torqueScenarioSpread.toFixed(1)} klbf·ft
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
