import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  Download,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  ZoomOut,
} from 'lucide-react';
import { AlertsAndModelView } from './components/AlertsAndModelView';
import { ControlSidebar } from './components/ControlSidebar';
import { DataTableView } from './components/DataTableView';
import { DepthInspector } from './components/DepthInspector';
import { SynchronizedPlots, SynchronizedPlotsHandle } from './components/SynchronizedPlots';
import { WellComparisonView } from './components/WellComparisonView';
import {
  buildOffsetWellPresets,
  computeScenarioKPIs,
  filterByMdRange,
  generateEngineeringAlerts,
} from './engine/analytics';
import { runDrillingSimulation } from './engine/drillingModel';
import {
  ChartOrientation,
  DEFAULT_PARAMS,
  DrillingParams,
  HookLoadCondition,
  ImportedWellDataset,
  LineStyleConvention,
  ScenarioId,
} from './types/drilling';
import {
  exportScenariosToCsv,
  exportScenariosToExcel,
  exportTechnicalPdfReport,
} from './utils/fileIO';

type WorkspaceTab = 'charts' | 'table' | 'alerts' | 'comparison';

export default function App() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('charts');
  const [params, setParams] = useState<DrillingParams>(DEFAULT_PARAMS);

  const [selectedScenarioFilter, setSelectedScenarioFilter] = useState<'ALL' | ScenarioId>('ALL');
  const [visibleScenarios, setVisibleScenarios] = useState<Record<ScenarioId, boolean>>({
    B_TIPO_J: true,
    E_ERD: true,
    F_ALTA_DLS: true,
  });
  const [visibleHookLoadConditions, setVisibleHookLoadConditions] = useState<
    Record<HookLoadCondition, boolean>
  >({
    PUW: true,
    ROT: true,
    SOW: true,
  });
  const [lineStyleConvention, setLineStyleConvention] =
    useState<LineStyleConvention>('reference_image');
  const [chartOrientation, setChartOrientation] = useState<ChartOrientation>('horizontal');
  const [showPlot3Legend, setShowPlot3Legend] = useState<boolean>(false);
  const [showSubtitles, setShowSubtitles] = useState<boolean>(false);

  // Synchronized vertical cursor state
  const [hoverMd, setHoverMd] = useState<number | null>(6550);
  const [lockedMd, setLockedMd] = useState<number | null>(null);
  const isCursorLocked = lockedMd !== null;
  const effectiveMd = lockedMd ?? hoverMd ?? 6550;

  // Imported / Neighbor datasets
  const [customDatasets, setCustomDatasets] = useState<ImportedWellDataset[]>([]);
  const [visibleOverlayIds, setVisibleOverlayIds] = useState<Record<string, boolean>>({});
  const [isExportingPdf, setIsExportingPdf] = useState(false);

  const plotsRef = useRef<SynchronizedPlotsHandle | null>(null);

  // Core Physics Simulation (MSE + Segmented Johancsik Torque & Drag)
  const simResult = useMemo(() => runDrillingSimulation(params), [params]);

  // Preset neighbor/historical wells linked to B Tipo J baseline
  const allOverlayDatasets = useMemo(() => {
    const presets = buildOffsetWellPresets(simResult.scenarios.B_TIPO_J);
    return [...customDatasets, ...presets];
  }, [simResult.scenarios.B_TIPO_J, customDatasets]);

  // KPIs across filtered MD interval
  const kpis = useMemo(() => {
    return (['B_TIPO_J', 'E_ERD', 'F_ALTA_DLS'] as ScenarioId[]).map((id) =>
      computeScenarioKPIs(id, filterByMdRange(simResult.scenarios[id], params.mdStart, params.mdEnd))
    );
  }, [simResult.scenarios, params.mdStart, params.mdEnd]);

  // Engineering Alerts
  const measuredDataset = useMemo(
    () => customDatasets.find((d) => visibleOverlayIds[d.id]) ?? customDatasets[0] ?? null,
    [customDatasets, visibleOverlayIds]
  );

  const alerts = useMemo(
    () => generateEngineeringAlerts(simResult.scenarios, params, measuredDataset),
    [simResult.scenarios, params, measuredDataset]
  );

  const handleChangeParams = useCallback((next: Partial<DrillingParams>) => {
    setParams((prev) => ({ ...prev, ...next }));
  }, []);

  const handleResetParams = useCallback(() => {
    setParams(DEFAULT_PARAMS);
    setSelectedScenarioFilter('ALL');
    setVisibleScenarios({ B_TIPO_J: true, E_ERD: true, F_ALTA_DLS: true });
    setVisibleHookLoadConditions({ PUW: true, ROT: true, SOW: true });
    setLineStyleConvention('reference_image');
    setChartOrientation('horizontal');
    setShowPlot3Legend(false);
    setShowSubtitles(false);
    setLockedMd(null);
    plotsRef.current?.resetZoom();
  }, []);

  const handleToggleScenario = useCallback((id: ScenarioId) => {
    setVisibleScenarios((prev) => ({ ...prev, [id]: !prev[id] }));
  }, []);

  const handleToggleHookLoadCondition = useCallback((cond: HookLoadCondition) => {
    setVisibleHookLoadConditions((prev) => ({ ...prev, [cond]: !prev[cond] }));
  }, []);

  const handleHoverMd = useCallback((md: number | null) => {
    if (md !== null) setHoverMd(Math.round(md / 50) * 50);
  }, []);

  const handleToggleLockMd = useCallback(
    (md: number) => {
      const snapped = Math.round(md / 50) * 50;
      if (lockedMd !== null && Math.abs(lockedMd - snapped) < 150) {
        setLockedMd(null);
      } else {
        setLockedMd(snapped);
        setHoverMd(snapped);
      }
    },
    [lockedMd]
  );

  const handleChangeScrubberMd = useCallback(
    (md: number) => {
      setHoverMd(md);
      if (isCursorLocked) {
        setLockedMd(md);
      }
    },
    [isCursorLocked]
  );

  const handleToggleScrubberLock = useCallback(() => {
    if (isCursorLocked) {
      setLockedMd(null);
    } else {
      setLockedMd(effectiveMd);
    }
  }, [isCursorLocked, effectiveMd]);

  const handleAddImportedDataset = useCallback((ds: ImportedWellDataset) => {
    setCustomDatasets((prev) => [ds, ...prev]);
    setVisibleOverlayIds((prev) => ({ ...prev, [ds.id]: true }));
  }, []);

  const handleRemoveImportedDataset = useCallback((id: string) => {
    setCustomDatasets((prev) => prev.filter((d) => d.id !== id));
    setVisibleOverlayIds((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }, []);

  const handleToggleOverlay = useCallback((id: string) => {
    setVisibleOverlayIds((prev) => ({ ...prev, [id]: !prev[id] }));
  }, []);

  const handleExportPdf = async () => {
    setIsExportingPdf(true);
    try {
      let chartImages: { rop?: string; torque?: string; hookLoad?: string } = {};
      if (plotsRef.current && activeTab === 'charts') {
        chartImages = await plotsRef.current.captureChartImages();
      }
      await exportTechnicalPdfReport({
        params,
        kpis,
        alerts,
        chartImages,
        buoyancyFactor: simResult.buoyancyFactor,
        chartOrientation,
      });
    } finally {
      setIsExportingPdf(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Top Bar (3-zone contract: Wordmark — Single-line Nav — 1 Primary Action) */}
      <header className="bg-white border-b border-slate-200 px-6 py-3 flex items-center justify-between gap-8">
        <span className="text-base font-bold tracking-tight text-[#0b2e59] whitespace-nowrap shrink-0">
          Drilling ROPlog c.a.
        </span>

        <nav className="flex items-center gap-6 overflow-x-auto text-xs font-medium text-slate-600">
          <button
            type="button"
            onClick={() => setActiveTab('charts')}
            className={`py-1 whitespace-nowrap shrink-0 border-b-2 transition-colors cursor-pointer ${
              activeTab === 'charts'
                ? 'border-[#0b2e59] text-[#0b2e59] font-semibold'
                : 'border-transparent hover:text-slate-900'
            }`}
          >
            Gráficos Sincronizados
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('table')}
            className={`py-1 whitespace-nowrap shrink-0 border-b-2 transition-colors cursor-pointer ${
              activeTab === 'table'
                ? 'border-[#0b2e59] text-[#0b2e59] font-semibold'
                : 'border-transparent hover:text-slate-900'
            }`}
          >
            Tabla por Profundidad
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('alerts')}
            className={`py-1 whitespace-nowrap shrink-0 border-b-2 transition-colors cursor-pointer ${
              activeTab === 'alerts'
                ? 'border-[#0b2e59] text-[#0b2e59] font-semibold'
                : 'border-transparent hover:text-slate-900'
            }`}
          >
            Alertas y Modelo ({alerts.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('comparison')}
            className={`py-1 whitespace-nowrap shrink-0 border-b-2 transition-colors cursor-pointer ${
              activeTab === 'comparison'
                ? 'border-[#0b2e59] text-[#0b2e59] font-semibold'
                : 'border-transparent hover:text-slate-900'
            }`}
          >
            Pozos Vecinos y Datos
          </button>
        </nav>

        <div className="shrink-0">
          <button
            type="button"
            onClick={handleExportPdf}
            disabled={isExportingPdf}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0b2e59] hover:bg-[#0f3d75] disabled:opacity-60 rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5" />
            {isExportingPdf ? 'Generando PDF...' : 'Exportar PDF'}
          </button>
        </div>
      </header>

      {/* Module Title & Workspace Toolbar */}
      <div className="bg-white border-b border-slate-200 px-6 py-2.5">
        <div className="max-w-[1520px] mx-auto flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-sm font-bold text-[#0b2e59] tracking-tight">
              DRILLING MECHANICS — ROP / TORQUE / HOOK LOAD
            </h1>
            <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-2">
              <span>Simulación sintética (no medición real de pozo)</span>
              <span aria-hidden="true">·</span>
              <span>Modelo MSE &amp; Torque &amp; Drag Johancsik segmentado</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-tabular">
                Escala MD: {params.mdStart.toLocaleString()}–{params.mdEnd.toLocaleString()} ft
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {activeTab === 'charts' && (
              <>
                <button
                  type="button"
                  onClick={() => plotsRef.current?.resetZoom()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded transition-colors whitespace-nowrap cursor-pointer"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                  Restablecer Zoom
                </button>
                <button
                  type="button"
                  onClick={() => plotsRef.current?.downloadCompositePng()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded transition-colors whitespace-nowrap cursor-pointer"
                >
                  <ImageIcon className="w-3.5 h-3.5" />
                  Exportar PNG
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() =>
                exportScenariosToCsv(simResult.scenarios, params.mdStart, params.mdEnd)
              }
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded transition-colors whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              CSV
            </button>
            <button
              type="button"
              onClick={() =>
                exportScenariosToExcel(simResult.scenarios, kpis, params.mdStart, params.mdEnd)
              }
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded transition-colors whitespace-nowrap cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Excel
            </button>
          </div>
        </div>
      </div>

      {/* Main Workspace */}
      <main className="flex-1 w-full max-w-[1520px] mx-auto px-4 md:px-6 py-4 flex flex-col lg:flex-row gap-4 items-start">
        <ControlSidebar
          params={params}
          onChangeParams={handleChangeParams}
          onResetParams={handleResetParams}
          selectedScenarioFilter={selectedScenarioFilter}
          onSelectScenarioFilter={setSelectedScenarioFilter}
          visibleScenarios={visibleScenarios}
          onToggleScenario={handleToggleScenario}
          visibleHookLoadConditions={visibleHookLoadConditions}
          onToggleHookLoadCondition={handleToggleHookLoadCondition}
          lineStyleConvention={lineStyleConvention}
          onChangeLineStyleConvention={setLineStyleConvention}
          showPlot3Legend={showPlot3Legend}
          onTogglePlot3Legend={() => setShowPlot3Legend((v) => !v)}
          showSubtitles={showSubtitles}
          onToggleSubtitles={() => setShowSubtitles((v) => !v)}
          chartOrientation={chartOrientation}
          onChangeChartOrientation={setChartOrientation}
          buoyancyFactor={simResult.buoyancyFactor}
          bitAreaIn2={simResult.bitAreaIn2}
        />

        <section className="flex-1 min-w-0 w-full space-y-4">
          {activeTab === 'charts' && (
            <>
              <SynchronizedPlots
                ref={plotsRef}
                scenarios={simResult.scenarios}
                mdStart={params.mdStart}
                mdEnd={params.mdEnd}
                selectedScenarioFilter={selectedScenarioFilter}
                visibleScenarios={visibleScenarios}
                visibleHookLoadConditions={visibleHookLoadConditions}
                lineStyleConvention={lineStyleConvention}
                chartOrientation={chartOrientation}
                onChangeChartOrientation={setChartOrientation}
                showPlot3Legend={showPlot3Legend}
                showSubtitles={showSubtitles}
                activeMd={effectiveMd}
                isCursorLocked={isCursorLocked}
                onHoverMd={handleHoverMd}
                onToggleLockMd={handleToggleLockMd}
                overlayDatasets={allOverlayDatasets}
                visibleOverlayIds={visibleOverlayIds}
              />

              <DepthInspector
                scenarios={simResult.scenarios}
                activeMd={effectiveMd}
                isCursorLocked={isCursorLocked}
                mdStart={params.mdStart}
                mdEnd={params.mdEnd}
                onChangeMd={handleChangeScrubberMd}
                onToggleLock={handleToggleScrubberLock}
                kpis={kpis}
              />
            </>
          )}

          {activeTab === 'table' && (
            <DataTableView
              scenarios={simResult.scenarios}
              mdStart={params.mdStart}
              mdEnd={params.mdEnd}
              onSelectDepthToInspect={(md) => {
                setLockedMd(md);
                setHoverMd(md);
                setActiveTab('charts');
              }}
            />
          )}

          {activeTab === 'alerts' && (
            <AlertsAndModelView
              alerts={alerts}
              params={params}
              buoyancyFactor={simResult.buoyancyFactor}
              bitAreaIn2={simResult.bitAreaIn2}
            />
          )}

          {activeTab === 'comparison' && (
            <WellComparisonView
              scenarios={simResult.scenarios}
              overlayDatasets={allOverlayDatasets}
              visibleOverlayIds={visibleOverlayIds}
              onToggleOverlay={handleToggleOverlay}
              onAddImportedDataset={handleAddImportedDataset}
              onRemoveImportedDataset={handleRemoveImportedDataset}
            />
          )}
        </section>
      </main>
    </div>
  );
}
