import React, { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info } from 'lucide-react';
import { AlertCategory, DrillingParams, EngineeringAlert } from '../types/drilling';

interface AlertsAndModelViewProps {
  alerts: EngineeringAlert[];
  params: DrillingParams;
  buoyancyFactor: number;
  bitAreaIn2: number;
}

export const AlertsAndModelView: React.FC<AlertsAndModelViewProps> = ({
  alerts,
  params,
  buoyancyFactor,
  bitAreaIn2,
}) => {
  const [catFilter, setCatFilter] = useState<'ALL' | AlertCategory>('ALL');

  const filteredAlerts = useMemo(() => {
    if (catFilter === 'ALL') return alerts;
    return alerts.filter((a) => a.category === catFilter);
  }, [alerts, catFilter]);

  return (
    <div className="space-y-4">
      {/* Alerts Section */}
      <div className="bg-white border border-slate-200 rounded-md p-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
          <div>
            <h3 className="text-sm font-bold text-[#0b2e59]">
              Alertas de Ingeniería y Diagnóstico Segmentado
            </h3>
            <p className="text-xs text-slate-500">
              Distingue observaciones de datos, desviaciones del modelo MSE/T&D e interpretaciones operacionales.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded">
            {(
              [
                'ALL',
                'OBSERVACIÓN DE DATOS',
                'DESVIACIÓN DEL MODELO',
                'INTERPRETACIÓN DE INGENIERÍA',
              ] as const
            ).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCatFilter(cat)}
                className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                  catFilter === cat
                    ? 'bg-white text-[#0b2e59] shadow-xs font-semibold'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {cat === 'ALL' ? `Todas (${alerts.length})` : cat}
              </button>
            ))}
          </div>
        </div>

        {filteredAlerts.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-500 flex flex-col items-center gap-2">
            <CheckCircle2 className="w-5 h-5 text-emerald-600" />
            <span>Sin alertas activas en esta categoría para los parámetros seleccionados.</span>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 mt-2">
            {filteredAlerts.map((alert) => {
              const sevColor =
                alert.severity === 'critical'
                  ? 'text-rose-700'
                  : alert.severity === 'warning'
                  ? 'text-amber-700'
                  : 'text-[#0b2e59]';
              return (
                <div key={alert.id} className="py-3 flex items-start gap-3">
                  <div className={`mt-0.5 shrink-0 ${sevColor}`}>
                    {alert.severity === 'info' ? (
                      <Info className="w-4 h-4" />
                    ) : (
                      <AlertTriangle className="w-4 h-4" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                      <span className={`font-semibold ${sevColor}`}>{alert.category}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-semibold text-slate-700">{alert.scenarioLabel}</span>
                      <span aria-hidden="true">·</span>
                      <span>Variable: {alert.variable}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular">MD {alert.mdRange}</span>
                    </div>
                    <div className="text-xs font-bold text-slate-900 mt-0.5">{alert.title}</div>
                    <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">{alert.detail}</p>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Mathematical Models & Assumptions Documentation */}
      <div className="bg-white border border-slate-200 rounded-md p-4">
        <div className="pb-3 border-b border-slate-200">
          <h3 className="text-sm font-bold text-[#0b2e59]">
            Documentación del Modelo Matemático y Supuestos de Torque & Drag
          </h3>
          <p className="text-xs text-slate-500">
            Todos los cálculos mantienen consistencia dimensional y operan por segmentos de 100 ft desde la barrena hasta superficie.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-3 text-xs text-slate-700 leading-relaxed">
          <div className="space-y-2">
            <h4 className="font-bold text-[#0b2e59]">1. Modelo de ROP y Energía Mecánica Específica (MSE)</h4>
            <p className="font-mono-tabular bg-slate-50 border border-slate-200 rounded p-2 text-[11px]">
              MSE (psi) = (WOB_lbf / A) + (120 × π × RPM × T_barrena) / (A × ROP)
            </p>
            <ul className="space-y-1 list-disc pl-4">
              <li>
                Área de barrena actual: <span className="font-mono-tabular font-semibold">A = {bitAreaIn2.toFixed(2)} in²</span> (diámetro {params.bitDiameterIn} in).
              </li>
              <li>
                Profundidad de corte (DOC): <span className="font-mono-tabular">DOC = ROP / (5 × RPM)</span> en in/rev.
              </li>
              <li>
                Incorpora transferencia efectiva de WOB bajo DLS, sobrebalance hidrostático por MW ({params.mwPpg} ppg) y resistencia UCS litológica.
              </li>
            </ul>
          </div>

          <div className="space-y-2">
            <h4 className="font-bold text-[#0b2e59]">2. Modelo Torque & Drag Segmentado (Johancsik Soft-String)</h4>
            <p className="font-mono-tabular bg-slate-50 border border-slate-200 rounded p-2 text-[11px]">
              BF = 1 − (MW / 65.5) = {buoyancyFactor.toFixed(4)} · Wf = W_aire × ΔL × BF
            </p>
            <ul className="space-y-1 list-disc pl-4">
              <li>
                Diferencia explícita de fricción entre <strong>hueco revestido</strong> (MD ≤ {params.casingShoeMd.toLocaleString()} ft, μ_CH = {params.muCasedHole}) y <strong>hueco abierto</strong> (μ_OH = {params.muOpenHole}).
              </li>
              <li>
                Fuerza normal por segmento: <span className="font-mono-tabular">N = √[(T·ΔAzm·sin I)² + (T·ΔInc + Wf·sin I)²]</span>.
              </li>
              <li>
                <strong>Hook Load</strong>: PUW suma arrastre axial (+μ·N), ROT anula el arrastre axial (fricción solo rotacional), SOW resta arrastre axial (−μ·N).
              </li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
};
