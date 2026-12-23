import React from 'react';
import { RotateCcw } from 'lucide-react';
import {
  BHAConfigId,
  ChartOrientation,
  DrillingParams,
  HookLoadCondition,
  LineStyleConvention,
  ScenarioId,
  SCENARIOS,
} from '../types/drilling';

interface ControlSidebarProps {
  params: DrillingParams;
  onChangeParams: (next: Partial<DrillingParams>) => void;
  onResetParams: () => void;
  selectedScenarioFilter: 'ALL' | ScenarioId;
  onSelectScenarioFilter: (val: 'ALL' | ScenarioId) => void;
  visibleScenarios: Record<ScenarioId, boolean>;
  onToggleScenario: (id: ScenarioId) => void;
  visibleHookLoadConditions: Record<HookLoadCondition, boolean>;
  onToggleHookLoadCondition: (cond: HookLoadCondition) => void;
  lineStyleConvention: LineStyleConvention;
  onChangeLineStyleConvention: (conv: LineStyleConvention) => void;
  showPlot3Legend: boolean;
  onTogglePlot3Legend: () => void;
  showSubtitles: boolean;
  onToggleSubtitles: () => void;
  chartOrientation: ChartOrientation;
  onChangeChartOrientation: (orientation: ChartOrientation) => void;
  buoyancyFactor: number;
  bitAreaIn2: number;
}

const SCENARIO_LIST: ScenarioId[] = ['B_TIPO_J', 'E_ERD', 'F_ALTA_DLS'];

interface SliderFieldProps {
  label: string;
  value: number;
  unit: string;
  min: number;
  max: number;
  step: number;
  onChange: (val: number) => void;
  decimals?: number;
}

function SliderField({
  label,
  value,
  unit,
  min,
  max,
  step,
  onChange,
  decimals = 0,
}: SliderFieldProps) {
  return (
    <div className="py-1.5">
      <div className="flex items-center justify-between text-xs mb-1">
        <span className="text-slate-700 font-medium">{label}</span>
        <span className="font-mono-tabular text-[#0b2e59] font-semibold">
          {value.toFixed(decimals)} {unit}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="w-full eng-slider"
      />
    </div>
  );
}

export const ControlSidebar: React.FC<ControlSidebarProps> = ({
  params,
  onChangeParams,
  onResetParams,
  selectedScenarioFilter,
  onSelectScenarioFilter,
  visibleScenarios,
  onToggleScenario,
  visibleHookLoadConditions,
  onToggleHookLoadCondition,
  lineStyleConvention,
  onChangeLineStyleConvention,
  showPlot3Legend,
  onTogglePlot3Legend,
  showSubtitles,
  onToggleSubtitles,
  chartOrientation,
  onChangeChartOrientation,
  buoyancyFactor,
  bitAreaIn2,
}) => {
  return (
    <aside className="w-full lg:w-[310px] shrink-0 bg-white border border-slate-200 rounded-md divide-y divide-slate-200 text-sm">
      {/* Header */}
      <div className="px-4 py-3 flex items-center justify-between">
        <div>
          <h2 className="text-sm font-bold text-[#0b2e59]">Parámetros de Simulación</h2>
          <p className="text-[11px] text-slate-500 font-mono-tabular">
            BF={buoyancyFactor.toFixed(4)} · A={bitAreaIn2.toFixed(2)} in²
          </p>
        </div>
        <button
          type="button"
          onClick={onResetParams}
          title="Restablecer valores de referencia"
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          Restablecer
        </button>
      </div>

      {/* Escenarios & Curvas */}
      <div className="px-4 py-3 space-y-2.5">
        <div className="text-xs font-semibold text-[#0b2e59]">Escenarios y Visibilidad</div>

        <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded">
          <button
            type="button"
            onClick={() => onSelectScenarioFilter('ALL')}
            className={`px-2 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
              selectedScenarioFilter === 'ALL'
                ? 'bg-white text-[#0b2e59] shadow-xs font-semibold'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Comparar 3
          </button>
          {SCENARIO_LIST.map((id) => (
            <button
              key={id}
              type="button"
              onClick={() => onSelectScenarioFilter(id)}
              className={`px-2 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                selectedScenarioFilter === id
                  ? 'bg-white text-[#0b2e59] shadow-xs font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {SCENARIOS[id].shortName}
            </button>
          ))}
        </div>

        {/* Individual scenario curve toggles */}
        <div className="space-y-1 pt-1">
          {SCENARIO_LIST.map((id) => {
            const meta = SCENARIOS[id];
            return (
              <label
                key={id}
                className="flex items-center justify-between text-xs py-0.5 cursor-pointer select-none"
              >
                <span className="flex items-center gap-2 text-slate-700">
                  <input
                    type="checkbox"
                    checked={visibleScenarios[id]}
                    onChange={() => onToggleScenario(id)}
                    className="rounded border-slate-300 text-[#0b2e59] focus:ring-[#0b2e59]"
                  />
                  <span
                    className="inline-block w-4 h-0.5"
                    style={{ backgroundColor: meta.color }}
                  />
                  <span className="font-medium">{meta.name}</span>
                </span>
              </label>
            );
          })}
        </div>

        {/* Hook Load condition toggles */}
        <div className="pt-1 border-t border-slate-100">
          <div className="text-[11px] font-medium text-slate-500 mb-1">
            Condiciones Hook Load
          </div>
          <div className="flex items-center gap-3 text-xs">
            {(['PUW', 'ROT', 'SOW'] as HookLoadCondition[]).map((cond) => (
              <label key={cond} className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={visibleHookLoadConditions[cond]}
                  onChange={() => onToggleHookLoadCondition(cond)}
                  className="rounded border-slate-300 text-[#0b2e59]"
                />
                <span className="font-mono-tabular font-medium text-slate-700">{cond}</span>
              </label>
            ))}
          </div>
        </div>

        {/* Legend & Line Style Configurator */}
        <div className="pt-1 border-t border-slate-100 space-y-1.5">
          <div className="text-[11px] font-medium text-slate-500">Estilo de Leyenda Hook Load</div>
          <select
            value={lineStyleConvention}
            onChange={(e) => onChangeLineStyleConvention(e.target.value as LineStyleConvention)}
            className="w-full text-xs border border-slate-300 rounded px-2 py-1.5 bg-white text-slate-800 focus:outline-none focus:border-[#0b2e59]"
          >
            <option value="reference_image">Imagen Ref.: — PUW ··· ROT - - SOW</option>
            <option value="solid_rot">Alternativo: — ROT - - PUW ··· SOW</option>
          </select>
          <div className="flex items-center justify-between text-xs pt-0.5">
            <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-600">
              <input
                type="checkbox"
                checked={showPlot3Legend}
                onChange={onTogglePlot3Legend}
                className="rounded border-slate-300"
              />
              <span>Leyenda Hook Load</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-600">
              <input
                type="checkbox"
                checked={showSubtitles}
                onChange={onToggleSubtitles}
                className="rounded border-slate-300"
              />
              <span>Subtítulos</span>
            </label>
          </div>
        </div>

        {/* Chart Orientation Toggle */}
        <div className="pt-1 border-t border-slate-100">
          <div className="text-[11px] font-medium text-slate-500 mb-1">
            Orientación de Gráficos
          </div>
          <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded">
            <button
              type="button"
              onClick={() => onChangeChartOrientation('horizontal')}
              className={`px-2 py-1 text-xs font-medium rounded transition-colors cursor-pointer ${
                chartOrientation === 'horizontal'
                  ? 'bg-white text-[#0b2e59] shadow-xs font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Horizontal
            </button>
            <button
              type="button"
              onClick={() => onChangeChartOrientation('vertical')}
              className={`px-2 py-1 text-xs font-medium rounded transition-colors cursor-pointer ${
                chartOrientation === 'vertical'
                  ? 'bg-white text-[#0b2e59] shadow-xs font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Vertical
            </button>
          </div>
        </div>
      </div>

      {/* Intervalo de Profundidad MD */}
      <div className="px-4 py-3 space-y-1">
        <div className="text-xs font-semibold text-[#0b2e59] mb-1">Intervalo de Profundidad (MD)</div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="block text-[11px] text-slate-500 mb-0.5">MD Inicial (ft)</label>
            <input
              type="number"
              min={0}
              max={11500}
              step={100}
              value={params.mdStart}
              onChange={(e) => {
                const v = Math.max(0, Math.min(params.mdEnd - 500, Number(e.target.value) || 0));
                onChangeParams({ mdStart: v });
              }}
              className="w-full text-xs font-mono-tabular border border-slate-300 rounded px-2 py-1 bg-white"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-500 mb-0.5">MD Final (ft)</label>
            <input
              type="number"
              min={500}
              max={12000}
              step={100}
              value={params.mdEnd}
              onChange={(e) => {
                const v = Math.min(12000, Math.max(params.mdStart + 500, Number(e.target.value) || 12000));
                onChangeParams({ mdEnd: v });
              }}
              className="w-full text-xs font-mono-tabular border border-slate-300 rounded px-2 py-1 bg-white"
            />
          </div>
        </div>
      </div>

      {/* Parámetros de Perforación (ROP & MSE) */}
      <div className="px-4 py-3 space-y-0.5">
        <div className="text-xs font-semibold text-[#0b2e59] mb-1">
          Perforación y Energía (MSE / ROP)
        </div>
        <SliderField
          label="WOB"
          value={params.wobKlbf}
          unit="klbf"
          min={5}
          max={45}
          step={1}
          onChange={(wobKlbf) => onChangeParams({ wobKlbf })}
        />
        <SliderField
          label="RPM"
          value={params.rpm}
          unit="rpm"
          min={40}
          max={180}
          step={5}
          onChange={(rpm) => onChangeParams({ rpm })}
        />
        <SliderField
          label="Calibración ROP"
          value={params.ropCalibrationPct}
          unit="%"
          min={50}
          max={150}
          step={2}
          onChange={(ropCalibrationPct) => onChangeParams({ ropCalibrationPct })}
        />
        <SliderField
          label="Diámetro Barrena"
          value={params.bitDiameterIn}
          unit="in"
          min={6.0}
          max={17.5}
          step={0.25}
          decimals={2}
          onChange={(bitDiameterIn) =>
            onChangeParams({ bitDiameterIn, holeDiameterIn: bitDiameterIn })
          }
        />
      </div>

      {/* Trayectoria, Lodo y Torque & Drag */}
      <div className="px-4 py-3 space-y-0.5">
        <div className="text-xs font-semibold text-[#0b2e59] mb-1">
          Fluido, Fricción y Trayectoria (T&D)
        </div>
        <SliderField
          label="Peso del Lodo (MW)"
          value={params.mwPpg}
          unit="ppg"
          min={8.5}
          max={16.5}
          step={0.1}
          decimals={1}
          onChange={(mwPpg) => onChangeParams({ mwPpg })}
        />
        <SliderField
          label="Fricción Hueco Abierto (μ_OH)"
          value={params.muOpenHole}
          unit=""
          min={0.15}
          max={0.45}
          step={0.01}
          decimals={2}
          onChange={(muOpenHole) => onChangeParams({ muOpenHole })}
        />
        <SliderField
          label="Fricción Revestido (μ_CH)"
          value={params.muCasedHole}
          unit=""
          min={0.10}
          max={0.35}
          step={0.01}
          decimals={2}
          onChange={(muCasedHole) => onChangeParams({ muCasedHole })}
        />
        <SliderField
          label="Multiplicador DLS"
          value={params.dlsMultiplier}
          unit="×"
          min={0.5}
          max={2.0}
          step={0.05}
          decimals={2}
          onChange={(dlsMultiplier) => onChangeParams({ dlsMultiplier })}
        />
        <SliderField
          label="Escala Inclinación"
          value={params.maxIncScale}
          unit="×"
          min={0.6}
          max={1.15}
          step={0.05}
          decimals={2}
          onChange={(maxIncScale) => onChangeParams({ maxIncScale })}
        />
        <SliderField
          label="Zapato Revestidor"
          value={params.casingShoeMd}
          unit="ft"
          min={1500}
          max={9000}
          step={250}
          onChange={(casingShoeMd) => onChangeParams({ casingShoeMd })}
        />

        <div className="pt-2">
          <label className="block text-[11px] font-medium text-slate-600 mb-1">
            Configuración BHA
          </label>
          <select
            value={params.bhaConfig}
            onChange={(e) => onChangeParams({ bhaConfig: e.target.value as BHAConfigId })}
            className="w-full text-xs border border-slate-300 rounded px-2 py-1.5 bg-white text-slate-800 focus:outline-none focus:border-[#0b2e59]"
          >
            <option value="standard">Estándar (600 ft DC 82 lb/ft + HWDP)</option>
            <option value="heavy">Pesada (850 ft DC 112 lb/ft · Alta Rigidez)</option>
            <option value="light">Liviana (450 ft Motor Dir. 64 lb/ft)</option>
          </select>
        </div>
      </div>
    </aside>
  );
};
