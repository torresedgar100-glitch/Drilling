import React, { useMemo, useState } from 'react';
import { DepthRecord, ScenarioId, SCENARIOS } from '../types/drilling';

interface DataTableViewProps {
  scenarios: Record<ScenarioId, DepthRecord[]>;
  mdStart: number;
  mdEnd: number;
  onSelectDepthToInspect: (md: number) => void;
}

export const DataTableView: React.FC<DataTableViewProps> = ({
  scenarios,
  mdStart,
  mdEnd,
  onSelectDepthToInspect,
}) => {
  const [selectedScenario, setSelectedScenario] = useState<ScenarioId>('B_TIPO_J');
  const [searchMd, setSearchMd] = useState('');

  const rows = useMemo(() => {
    const base = scenarios[selectedScenario].filter((r) => r.md >= mdStart && r.md <= mdEnd);
    if (!searchMd.trim()) return base;
    const q = searchMd.trim().toLowerCase();
    return base.filter(
      (r) => String(r.md).includes(q) || r.formation.toLowerCase().includes(q)
    );
  }, [scenarios, selectedScenario, mdStart, mdEnd, searchMd]);

  return (
    <div className="bg-white border border-slate-200 rounded-md p-4">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
        <div>
          <h3 className="text-sm font-bold text-[#0b2e59]">
            Tabla de Datos por Profundidad (Estructura Completa)
          </h3>
          <p className="text-xs text-slate-500">
            Haga clic en cualquier fila para sincronizar el cursor vertical en los tres gráficos.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded">
            {(['B_TIPO_J', 'E_ERD', 'F_ALTA_DLS'] as ScenarioId[]).map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => setSelectedScenario(id)}
                className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                  selectedScenario === id
                    ? 'bg-white text-[#0b2e59] shadow-xs font-semibold'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {SCENARIOS[id].name}
              </button>
            ))}
          </div>

          <input
            type="text"
            value={searchMd}
            onChange={(e) => setSearchMd(e.target.value)}
            placeholder="Filtrar MD o formación..."
            className="text-xs border border-slate-300 rounded px-2.5 py-1.5 w-44 focus:outline-none focus:border-[#0b2e59]"
          />
        </div>
      </div>

      <div className="overflow-x-auto max-h-[540px] mt-3">
        <table className="w-full text-xs border-collapse">
          <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-600 z-10">
            <tr>
              <th className="py-2 px-2 text-right font-semibold">MD (ft)</th>
              <th className="py-2 px-2 text-right font-semibold">TVD (ft)</th>
              <th className="py-2 px-2 text-right font-semibold">ROP (ft/h)</th>
              <th className="py-2 px-2 text-right font-semibold">WOB (klbf)</th>
              <th className="py-2 px-2 text-right font-semibold">RPM</th>
              <th className="py-2 px-2 text-right font-semibold">Torque (klbf·ft)</th>
              <th className="py-2 px-2 text-right font-semibold">HL PUW</th>
              <th className="py-2 px-2 text-right font-semibold">HL ROT</th>
              <th className="py-2 px-2 text-right font-semibold">HL SOW</th>
              <th className="py-2 px-2 text-right font-semibold">Inc (°)</th>
              <th className="py-2 px-2 text-right font-semibold">Azm (°)</th>
              <th className="py-2 px-2 text-right font-semibold">DLS</th>
              <th className="py-2 px-2 text-right font-semibold">MW (ppg)</th>
              <th className="py-2 px-2 text-right font-semibold">MSE (psi)</th>
              <th className="py-2 px-2 text-left font-semibold">Formación</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r) => (
              <tr
                key={r.md}
                onClick={() => onSelectDepthToInspect(r.md)}
                className="hover:bg-blue-50/50 cursor-pointer transition-colors"
              >
                <td className="py-1.5 px-2 text-right font-mono-tabular font-semibold text-[#0b2e59]">
                  {r.md.toLocaleString()}
                </td>
                <td className="py-1.5 px-2 text-right font-mono-tabular text-slate-600">
                  {r.tvd.toFixed(0)}
                </td>
                <td className="py-1.5 px-2 text-right font-mono-tabular font-medium text-slate-900">
                  {r.rop.toFixed(1)}
                </td>
                <td className="py-1.5 px-2 text-right font-mono-tabular text-slate-600">
                  {r.wob.toFixed(0)}
                </td>
                <td className="py-1.5 px-2 text-right font-mono-tabular text-slate-600">
                  {r.rpm.toFixed(0)}
                </td>
                <td className="py-1.5 px-2 text-right font-mono-tabular font-medium text-slate-900">
                  {r.torque.toFixed(2)}
                </td>
                <td className="py-1.5 px-2 text-right font-mono-tabular text-slate-900">
                  {r.hookLoadPUW.toFixed(1)}
                </td>
                <td className="py-1.5 px-2 text-right font-mono-tabular text-slate-700">
                  {r.hookLoadROT.toFixed(1)}
                </td>
                <td className="py-1.5 px-2 text-right font-mono-tabular text-slate-700">
                  {r.hookLoadSOW.toFixed(1)}
                </td>
                <td className="py-1.5 px-2 text-right font-mono-tabular text-slate-600">
                  {r.inclination.toFixed(1)}
                </td>
                <td className="py-1.5 px-2 text-right font-mono-tabular text-slate-600">
                  {r.azimuth.toFixed(1)}
                </td>
                <td className="py-1.5 px-2 text-right font-mono-tabular text-slate-600">
                  {r.dls.toFixed(2)}
                </td>
                <td className="py-1.5 px-2 text-right font-mono-tabular text-slate-600">
                  {r.mw.toFixed(1)}
                </td>
                <td className="py-1.5 px-2 text-right font-mono-tabular text-slate-600">
                  {r.mse.toLocaleString()}
                </td>
                <td className="py-1.5 px-2 text-left text-slate-600 truncate max-w-[180px]">
                  {r.formation}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
