import React, { useRef, useState } from 'react';
import { Download, FileSpreadsheet, Upload, X } from 'lucide-react';
import { computeScenarioKPIs } from '../engine/analytics';
import { parseWellDataFile } from '../utils/fileIO';
import { DepthRecord, ImportedWellDataset, ScenarioId, SCENARIOS } from '../types/drilling';

interface WellComparisonViewProps {
  scenarios: Record<ScenarioId, DepthRecord[]>;
  overlayDatasets: ImportedWellDataset[];
  visibleOverlayIds: Record<string, boolean>;
  onToggleOverlay: (id: string) => void;
  onAddImportedDataset: (ds: ImportedWellDataset) => void;
  onRemoveImportedDataset: (id: string) => void;
}

export const WellComparisonView: React.FC<WellComparisonViewProps> = ({
  scenarios,
  overlayDatasets,
  visibleOverlayIds,
  onToggleOverlay,
  onAddImportedDataset,
  onRemoveImportedDataset,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadSuccess, setUploadSuccess] = useState<string | null>(null);
  const [targetScenario, setTargetScenario] = useState<ScenarioId>('B_TIPO_J');

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadError(null);
    setUploadSuccess(null);
    try {
      const ds = await parseWellDataFile(file);
      onAddImportedDataset(ds);
      setUploadSuccess(`Archivo "${file.name}" cargado (${ds.records.length} registros de MD).`);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Error al procesar el archivo.');
    } finally {
      e.target.value = '';
    }
  };

  const downloadCsvTemplate = () => {
    const headers = [
      'MD',
      'TVD',
      'ROP',
      'WOB',
      'RPM',
      'Torque',
      'Hook Load PUW',
      'Hook Load ROT',
      'Hook Load SOW',
      'Inclination',
      'Azimuth',
      'DLS',
      'MW',
    ].join(',');
    const sampleRows = scenarios.B_TIPO_J.slice(0, 15).map((r) =>
      [
        r.md,
        r.tvd,
        (r.rop * 1.03).toFixed(2),
        r.wob,
        r.rpm,
        (r.torque * 1.06).toFixed(2),
        (r.hookLoadPUW * 1.02).toFixed(1),
        r.hookLoadROT.toFixed(1),
        (r.hookLoadSOW * 0.98).toFixed(1),
        r.inclination,
        r.azimuth,
        r.dls,
        r.mw,
      ].join(',')
    );
    const blob = new Blob([[headers, ...sampleRows].join('\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'Plantilla_Datos_Pozo_ROPlog.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const targetKpi = computeScenarioKPIs(targetScenario, scenarios[targetScenario]);

  return (
    <div className="space-y-4">
      {/* CSV / Excel Import Panel */}
      <div className="bg-white border border-slate-200 rounded-md p-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
          <div>
            <h3 className="text-sm font-bold text-[#0b2e59]">
              Importación de Datos Históricos / Medidos (CSV y Excel)
            </h3>
            <p className="text-xs text-slate-500">
              Columnas mínimas: MD, TVD, ROP, WOB, RPM, Torque, Hook Load PUW, Hook Load ROT, Hook Load SOW, Inclination, Azimuth, DLS, MW.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={downloadCsvTemplate}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded transition-colors whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Descargar Plantilla CSV
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#0b2e59] hover:bg-[#0f3d75] rounded transition-colors whitespace-nowrap cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              Cargar CSV / Excel
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.xlsx,.xls"
              onChange={handleFileChange}
              className="hidden"
            />
          </div>
        </div>

        {uploadError && (
          <div className="mt-3 p-2.5 text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded">
            {uploadError}
          </div>
        )}
        {uploadSuccess && (
          <div className="mt-3 p-2.5 text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded">
            {uploadSuccess}
          </div>
        )}

        {/* Active Overlays & Neighbor Wells */}
        <div className="mt-3 space-y-2">
          <div className="text-xs font-semibold text-slate-700">
            Pozos Vecinos, Históricos y Archivos Cargados (Superposición en Gráficos)
          </div>
          <div className="divide-y divide-slate-100 border border-slate-200 rounded">
            {overlayDatasets.map((ds) => {
              const isCustom = ds.wellType === 'Datos Medidos (CSV/Excel)';
              return (
                <div
                  key={ds.id}
                  className="px-3 py-2 flex items-center justify-between gap-3 text-xs hover:bg-slate-50"
                >
                  <label className="flex items-center gap-2.5 cursor-pointer flex-1 min-w-0">
                    <input
                      type="checkbox"
                      checked={Boolean(visibleOverlayIds[ds.id])}
                      onChange={() => onToggleOverlay(ds.id)}
                      className="rounded border-slate-300 text-[#0b2e59]"
                    />
                    <span
                      className="inline-block w-4 h-0.5 shrink-0"
                      style={{ backgroundColor: ds.color }}
                    />
                    <span className="font-semibold text-slate-900 truncate">{ds.name}</span>
                    <span className="text-slate-500 whitespace-nowrap">
                      · {ds.wellType} · {ds.records.length} pts
                    </span>
                  </label>
                  {isCustom && (
                    <button
                      type="button"
                      onClick={() => onRemoveImportedDataset(ds.id)}
                      className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                      title="Eliminar conjunto importado"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Target Well vs Historical / Neighbor Comparison Table */}
      <div className="bg-white border border-slate-200 rounded-md p-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="w-4 h-4 text-[#0b2e59]" />
            <h3 className="text-sm font-bold text-[#0b2e59]">
              Comparación: Pozo Objetivo vs Pozos Vecinos e Históricos
            </h3>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <span className="text-slate-600">Pozo Objetivo:</span>
            <select
              value={targetScenario}
              onChange={(e) => setTargetScenario(e.target.value as ScenarioId)}
              className="border border-slate-300 rounded px-2 py-1 text-xs bg-white font-medium text-[#0b2e59]"
            >
              {(['B_TIPO_J', 'E_ERD', 'F_ALTA_DLS'] as ScenarioId[]).map((id) => (
                <option key={id} value={id}>
                  {SCENARIOS[id].name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="overflow-x-auto pt-3">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 text-left">
                <th className="py-2 pr-3 font-semibold">Pozo / Escenario</th>
                <th className="py-2 px-2 font-semibold">Origen</th>
                <th className="py-2 px-2 font-semibold text-right">ROP Prom (ft/h)</th>
                <th className="py-2 px-2 font-semibold text-right">Δ ROP vs Objetivo</th>
                <th className="py-2 px-2 font-semibold text-right">Torque Máx (klbf·ft)</th>
                <th className="py-2 px-2 font-semibold text-right">Δ Torque vs Objetivo</th>
                <th className="py-2 pl-2 font-semibold text-right">HL PUW Máx (klbf)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              <tr className="bg-blue-50/40 font-semibold">
                <td className="py-2 pr-3 text-[#0b2e59]">
                  {SCENARIOS[targetScenario].name} (Objetivo)
                </td>
                <td className="py-2 px-2 text-slate-600">Simulación Activa</td>
                <td className="py-2 px-2 text-right font-mono-tabular">{targetKpi.avgRop}</td>
                <td className="py-2 px-2 text-right font-mono-tabular text-slate-400">0.0</td>
                <td className="py-2 px-2 text-right font-mono-tabular">{targetKpi.maxTorque}</td>
                <td className="py-2 px-2 text-right font-mono-tabular text-slate-400">0.00</td>
                <td className="py-2 pl-2 text-right font-mono-tabular">
                  {targetKpi.maxHookLoadPuw}
                </td>
              </tr>

              {overlayDatasets.map((ds) => {
                const avgRop =
                  ds.records.reduce((s, r) => s + r.rop, 0) / Math.max(1, ds.records.length);
                const maxTq = Math.max(...ds.records.map((r) => r.torque));
                const maxPuw = Math.max(...ds.records.map((r) => r.hookLoadPUW));
                const dRop = avgRop - targetKpi.avgRop;
                const dTq = maxTq - targetKpi.maxTorque;
                return (
                  <tr key={ds.id} className="hover:bg-slate-50">
                    <td className="py-2 pr-3 font-medium text-slate-900">{ds.name}</td>
                    <td className="py-2 px-2 text-slate-600">{ds.wellType}</td>
                    <td className="py-2 px-2 text-right font-mono-tabular">{avgRop.toFixed(1)}</td>
                    <td
                      className={`py-2 px-2 text-right font-mono-tabular font-semibold ${
                        dRop >= 0 ? 'text-emerald-700' : 'text-amber-700'
                      }`}
                    >
                      {dRop >= 0 ? '+' : ''}
                      {dRop.toFixed(1)}
                    </td>
                    <td className="py-2 px-2 text-right font-mono-tabular">{maxTq.toFixed(2)}</td>
                    <td
                      className={`py-2 px-2 text-right font-mono-tabular font-semibold ${
                        dTq <= 0 ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      {dTq >= 0 ? '+' : ''}
                      {dTq.toFixed(2)}
                    </td>
                    <td className="py-2 pl-2 text-right font-mono-tabular">{maxPuw.toFixed(1)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
