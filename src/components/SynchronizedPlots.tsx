import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
} from 'react';
import Plotly from 'plotly.js-dist-min';
import {
  ChartOrientation,
  DepthRecord,
  HookLoadCondition,
  ImportedWellDataset,
  LineStyleConvention,
  ScenarioId,
  SCENARIOS,
} from '../types/drilling';

export interface SynchronizedPlotsHandle {
  captureChartImages: () => Promise<{ rop?: string; torque?: string; hookLoad?: string }>;
  downloadCompositePng: () => Promise<void>;
  resetZoom: () => void;
}

interface SynchronizedPlotsProps {
  scenarios: Record<ScenarioId, DepthRecord[]>;
  mdStart: number;
  mdEnd: number;
  selectedScenarioFilter: 'ALL' | ScenarioId;
  visibleScenarios: Record<ScenarioId, boolean>;
  visibleHookLoadConditions: Record<HookLoadCondition, boolean>;
  lineStyleConvention: LineStyleConvention;
  chartOrientation: ChartOrientation;
  onChangeChartOrientation: (orientation: ChartOrientation) => void;
  showPlot3Legend: boolean;
  showSubtitles: boolean;
  activeMd: number | null;
  isCursorLocked: boolean;
  onHoverMd: (md: number | null) => void;
  onToggleLockMd: (md: number) => void;
  overlayDatasets: ImportedWellDataset[];
  visibleOverlayIds: Record<string, boolean>;
}

const SCENARIO_ORDER: ScenarioId[] = ['B_TIPO_J', 'E_ERD', 'F_ALTA_DLS'];

function getDashStyle(
  cond: HookLoadCondition,
  convention: LineStyleConvention
): 'solid' | 'dash' | 'dot' {
  if (convention === 'reference_image') {
    if (cond === 'PUW') return 'solid';
    if (cond === 'ROT') return 'dot';
    return 'dash';
  }
  if (cond === 'ROT') return 'solid';
  if (cond === 'PUW') return 'dash';
  return 'dot';
}

export const SynchronizedPlots = forwardRef<SynchronizedPlotsHandle, SynchronizedPlotsProps>(
  function SynchronizedPlots(
    {
      scenarios,
      mdStart,
      mdEnd,
      selectedScenarioFilter,
      visibleScenarios,
      visibleHookLoadConditions,
      lineStyleConvention,
      chartOrientation,
      onChangeChartOrientation,
      showPlot3Legend,
      showSubtitles,
      activeMd,
      isCursorLocked,
      onHoverMd,
      onToggleLockMd,
      overlayDatasets,
      visibleOverlayIds,
    },
    ref
  ) {
    const ropDivRef = useRef<HTMLDivElement | null>(null);
    const torqueDivRef = useRef<HTMLDivElement | null>(null);
    const hlDivRef = useRef<HTMLDivElement | null>(null);

    const isSyncingRelayoutRef = useRef(false);
    const isSyncingHoverRef = useRef(false);
    const zoomedDepthRangeRef = useRef<[number, number] | null>(null);

    const isVertical = chartOrientation === 'vertical';

    const effectiveScenarios = useMemo(() => {
      return SCENARIO_ORDER.filter((id) => {
        if (selectedScenarioFilter !== 'ALL' && id !== selectedScenarioFilter) return false;
        return visibleScenarios[id];
      });
    }, [selectedScenarioFilter, visibleScenarios]);

    const filteredData = useMemo(() => {
      const minMd = Math.min(mdStart, mdEnd);
      const maxMd = Math.max(mdStart, mdEnd);
      const out: Record<ScenarioId, DepthRecord[]> = {
        B_TIPO_J: [],
        E_ERD: [],
        F_ALTA_DLS: [],
      };
      for (const id of SCENARIO_ORDER) {
        out[id] = scenarios[id].filter((r) => r.md >= minMd && r.md <= maxMd);
      }
      return out;
    }, [scenarios, mdStart, mdEnd]);

    const defaultDepthRange = useMemo<[number, number]>(() => {
      const minMd = Math.min(mdStart, mdEnd);
      const maxMd = Math.max(mdStart, mdEnd);
      const pad = Math.max(150, (maxMd - minMd) * 0.042);
      return isVertical ? [maxMd + pad, minMd - pad] : [minMd - pad, maxMd + pad];
    }, [mdStart, mdEnd, isVertical]);

    // Reset manual zoom when user changes MD range or chart orientation
    useEffect(() => {
      zoomedDepthRangeRef.current = null;
    }, [mdStart, mdEnd, chartOrientation]);

    const buildCursorShapes = useCallback(
      (md: number | null): Partial<Plotly.Shape>[] => {
        if (md === null) return [];
        const lineStyle = {
          color: isCursorLocked ? '#dc2626' : '#0b2e59',
          width: isCursorLocked ? 1.6 : 1.2,
          dash: (isCursorLocked ? 'solid' : 'dot') as 'solid' | 'dot',
        };
        if (isVertical) {
          return [
            {
              type: 'line',
              xref: 'paper',
              yref: 'y',
              x0: 0,
              x1: 1,
              y0: md,
              y1: md,
              line: lineStyle,
            },
          ];
        }
        return [
          {
            type: 'line',
            xref: 'x',
            yref: 'paper',
            x0: md,
            x1: md,
            y0: 0,
            y1: 1,
            line: lineStyle,
          },
        ];
      },
      [isCursorLocked, isVertical]
    );

    const depthAxisConfig = useMemo<Partial<Plotly.LayoutAxis>>(() => {
      const range = zoomedDepthRangeRef.current ?? defaultDepthRange;
      return {
        range,
        autorange: false,
        showgrid: true,
        gridcolor: '#e2e8f0',
        gridwidth: 1,
        zeroline: false,
        mirror: true,
        showline: true,
        linecolor: '#0b2e59',
        linewidth: 1.2,
        ticks: 'outside',
        tickcolor: '#0b2e59',
        ticklen: 4,
        tickfont: {
          family: 'Plus Jakarta Sans, sans-serif',
          size: 11,
          color: '#0f172a',
        },
        dtick: Math.max(500, Math.round((mdEnd - mdStart) / 6 / 500) * 500) || 2000,
      };
    }, [defaultDepthRange, mdStart, mdEnd]);

    const valueAxisStyle: Partial<Plotly.LayoutAxis> = useMemo(
      () => ({
        showgrid: true,
        gridcolor: '#e2e8f0',
        gridwidth: 1,
        zeroline: false,
        mirror: true,
        showline: true,
        linecolor: '#0b2e59',
        linewidth: 1.2,
        ticks: 'outside',
        tickcolor: '#0b2e59',
        ticklen: 4,
        tickfont: {
          family: 'Plus Jakarta Sans, sans-serif',
          size: 11,
          color: '#0f172a',
        },
        title: {
          font: {
            family: 'Plus Jakarta Sans, sans-serif',
            size: 12,
            color: '#0b2e59',
          },
          standoff: isVertical ? 8 : 10,
        },
      }),
      [isVertical]
    );

    // Build Traces for Plot 1 (ROP), Plot 2 (Torque), Plot 3 (Hook Load)
    const ropTraces = useMemo<Plotly.Data[]>(() => {
      const traces: Plotly.Data[] = effectiveScenarios.map((id) => {
        const recs = filteredData[id];
        const meta = SCENARIOS[id];
        const mdVals = recs.map((r) => r.md);
        const ropVals = recs.map((r) => r.rop);
        return {
          x: isVertical ? ropVals : mdVals,
          y: isVertical ? mdVals : ropVals,
          type: 'scatter',
          mode: 'lines',
          name: meta.name,
          line: {
            color: meta.color,
            width: 1.65,
          },
          hovertemplate: isVertical
            ? `<b>${meta.name}</b><br>MD: %{y:,.0f} ft<br>ROP: %{x:.2f} ft/h<extra></extra>`
            : `<b>${meta.name}</b><br>MD: %{x:,.0f} ft<br>ROP: %{y:.2f} ft/h<extra></extra>`,
        };
      });

      overlayDatasets.forEach((ds) => {
        if (!visibleOverlayIds[ds.id]) return;
        const recs = ds.records.filter((r) => r.md >= mdStart && r.md <= mdEnd);
        const mdVals = recs.map((r) => r.md);
        const ropVals = recs.map((r) => r.rop);
        traces.push({
          x: isVertical ? ropVals : mdVals,
          y: isVertical ? mdVals : ropVals,
          type: 'scatter',
          mode: 'lines',
          name: `${ds.name} (${ds.wellType === 'Datos Medidos (CSV/Excel)' ? 'Medido' : 'Vecino'})`,
          line: {
            color: ds.color,
            width: 1.5,
            dash: 'dashdot',
          },
          hovertemplate: isVertical
            ? `<b>${ds.name}</b><br>MD: %{y:,.0f} ft<br>ROP: %{x:.2f} ft/h<extra></extra>`
            : `<b>${ds.name}</b><br>MD: %{x:,.0f} ft<br>ROP: %{y:.2f} ft/h<extra></extra>`,
        });
      });

      return traces;
    }, [effectiveScenarios, filteredData, overlayDatasets, visibleOverlayIds, mdStart, mdEnd, isVertical]);

    const torqueTraces = useMemo<Plotly.Data[]>(() => {
      const traces: Plotly.Data[] = effectiveScenarios.map((id) => {
        const recs = filteredData[id];
        const meta = SCENARIOS[id];
        const mdVals = recs.map((r) => r.md);
        const tqVals = recs.map((r) => r.torque);
        return {
          x: isVertical ? tqVals : mdVals,
          y: isVertical ? mdVals : tqVals,
          type: 'scatter',
          mode: 'lines',
          name: meta.name,
          line: {
            color: meta.color,
            width: 1.9,
          },
          hovertemplate: isVertical
            ? `<b>${meta.name}</b><br>MD: %{y:,.0f} ft<br>Torque: %{x:.2f} klbf·ft<extra></extra>`
            : `<b>${meta.name}</b><br>MD: %{x:,.0f} ft<br>Torque: %{y:.2f} klbf·ft<extra></extra>`,
        };
      });

      overlayDatasets.forEach((ds) => {
        if (!visibleOverlayIds[ds.id]) return;
        const recs = ds.records.filter((r) => r.md >= mdStart && r.md <= mdEnd);
        const mdVals = recs.map((r) => r.md);
        const tqVals = recs.map((r) => r.torque);
        traces.push({
          x: isVertical ? tqVals : mdVals,
          y: isVertical ? mdVals : tqVals,
          type: 'scatter',
          mode: 'lines',
          name: ds.name,
          line: {
            color: ds.color,
            width: 1.5,
            dash: 'dashdot',
          },
          hovertemplate: isVertical
            ? `<b>${ds.name}</b><br>MD: %{y:,.0f} ft<br>Torque: %{x:.2f} klbf·ft<extra></extra>`
            : `<b>${ds.name}</b><br>MD: %{x:,.0f} ft<br>Torque: %{y:.2f} klbf·ft<extra></extra>`,
        });
      });

      return traces;
    }, [effectiveScenarios, filteredData, overlayDatasets, visibleOverlayIds, mdStart, mdEnd, isVertical]);

    const hookLoadTraces = useMemo<Plotly.Data[]>(() => {
      const traces: Plotly.Data[] = [];
      const conditions: { key: HookLoadCondition; label: string; field: keyof DepthRecord }[] = [
        { key: 'PUW', label: 'PUW', field: 'hookLoadPUW' },
        { key: 'ROT', label: 'ROT', field: 'hookLoadROT' },
        { key: 'SOW', label: 'SOW', field: 'hookLoadSOW' },
      ];

      for (const id of effectiveScenarios) {
        const recs = filteredData[id];
        const meta = SCENARIOS[id];
        const mdVals = recs.map((r) => r.md);
        for (const cond of conditions) {
          if (!visibleHookLoadConditions[cond.key]) continue;
          const hlVals = recs.map((r) => r[cond.field] as number);
          traces.push({
            x: isVertical ? hlVals : mdVals,
            y: isVertical ? mdVals : hlVals,
            type: 'scatter',
            mode: 'lines',
            name: `${meta.name} — ${cond.label}`,
            line: {
              color: meta.color,
              width: 1.9,
              dash: getDashStyle(cond.key, lineStyleConvention),
            },
            hovertemplate: isVertical
              ? `<b>${meta.name} (${cond.label})</b><br>MD: %{y:,.0f} ft<br>Hook Load: %{x:.1f} klbf<extra></extra>`
              : `<b>${meta.name} (${cond.label})</b><br>MD: %{x:,.0f} ft<br>Hook Load: %{y:.1f} klbf<extra></extra>`,
          });
        }
      }

      overlayDatasets.forEach((ds) => {
        if (!visibleOverlayIds[ds.id]) return;
        const recs = ds.records.filter((r) => r.md >= mdStart && r.md <= mdEnd);
        if (visibleHookLoadConditions.ROT) {
          const mdVals = recs.map((r) => r.md);
          const hlVals = recs.map((r) => r.hookLoadROT);
          traces.push({
            x: isVertical ? hlVals : mdVals,
            y: isVertical ? mdVals : hlVals,
            type: 'scatter',
            mode: 'lines',
            name: `${ds.name} — ROT`,
            line: { color: ds.color, width: 1.5, dash: 'dashdot' },
            hovertemplate: isVertical
              ? `<b>${ds.name} (ROT)</b><br>MD: %{y:,.0f} ft<br>HL ROT: %{x:.1f} klbf<extra></extra>`
              : `<b>${ds.name} (ROT)</b><br>MD: %{x:,.0f} ft<br>HL ROT: %{y:.1f} klbf<extra></extra>`,
          });
        }
      });

      return traces;
    }, [
      effectiveScenarios,
      filteredData,
      visibleHookLoadConditions,
      lineStyleConvention,
      overlayDatasets,
      visibleOverlayIds,
      mdStart,
      mdEnd,
      isVertical,
    ]);

    const varRanges = useMemo(() => {
      let maxRop = 70;
      let minRop = 10;
      let maxTq = 32;
      let maxHl = 365;

      for (const id of effectiveScenarios) {
        for (const r of filteredData[id]) {
          if (r.rop > maxRop) maxRop = r.rop;
          if (r.rop < minRop) minRop = r.rop;
          if (r.torque > maxTq) maxTq = r.torque;
          if (r.hookLoadPUW > maxHl) maxHl = r.hookLoadPUW;
        }
      }
      return {
        rop: [Math.max(0, Math.floor(minRop - 4)), Math.ceil(Math.max(74, maxRop + 5))] as [
          number,
          number,
        ],
        torque: [-1.5, Math.ceil(Math.max(33.5, maxTq * 1.06))] as [number, number],
        hookLoad: [-15, Math.ceil(Math.max(382, maxHl * 1.06))] as [number, number],
      };
    }, [effectiveScenarios, filteredData]);

    // Render / Update Plot 1, Plot 2, Plot 3 using Plotly.react
    useEffect(() => {
      const ropEl = ropDivRef.current;
      const tqEl = torqueDivRef.current;
      const hlEl = hlDivRef.current;
      if (!ropEl || !tqEl || !hlEl) return;

      const cursorShapes = buildCursorShapes(activeMd);

      const baseLayout: Partial<Plotly.Layout> = {
        paper_bgcolor: '#ffffff',
        plot_bgcolor: '#ffffff',
        hovermode: isVertical ? 'y' : 'x',
        dragmode: 'zoom',
        font: {
          family: 'Plus Jakarta Sans, sans-serif',
          color: '#0f172a',
        },
        shapes: cursorShapes,
      };

      const plotConfig: Partial<Plotly.Config> = {
        responsive: true,
        displayModeBar: false,
      };

      let ropLayout: Partial<Plotly.Layout>;
      let tqLayout: Partial<Plotly.Layout>;
      let hlLayout: Partial<Plotly.Layout>;

      if (isVertical) {
        const vTopMargin = showSubtitles ? 74 : 52;
        const vBotMargin = 18;
        ropLayout = {
          ...baseLayout,
          margin: { l: 64, r: 10, t: vTopMargin, b: vBotMargin },
          title: showSubtitles
            ? {
                text: 'ROP vs MD',
                font: { size: 11.5, color: '#0b2e59', family: 'Plus Jakarta Sans, sans-serif' },
                x: 0.5,
                xanchor: 'center',
                y: 0.99,
              }
            : undefined,
          xaxis: {
            ...valueAxisStyle,
            side: 'top',
            range: varRanges.rop,
            dtick: 10,
            title: { ...valueAxisStyle.title, text: 'ROP (ft/h)' },
          },
          yaxis: {
            ...depthAxisConfig,
            showticklabels: true,
            title: {
              text: 'MD (ft)',
              font: { family: 'Plus Jakarta Sans, sans-serif', size: 12, color: '#0b2e59' },
              standoff: 8,
            },
          },
          showlegend: true,
          legend: {
            x: 0.97,
            y: 0.98,
            xanchor: 'right',
            yanchor: 'top',
            bgcolor: 'rgba(255,255,255,0.94)',
            bordercolor: '#cbd5e1',
            borderwidth: 1,
            font: { size: 10.5, color: '#0f172a' },
          },
        };

        tqLayout = {
          ...baseLayout,
          margin: { l: 14, r: 10, t: vTopMargin, b: vBotMargin },
          title: showSubtitles
            ? {
                text: 'Surface Torque vs MD',
                font: { size: 11.5, color: '#0b2e59', family: 'Plus Jakarta Sans, sans-serif' },
                x: 0.5,
                xanchor: 'center',
                y: 0.99,
              }
            : undefined,
          xaxis: {
            ...valueAxisStyle,
            side: 'top',
            range: varRanges.torque,
            dtick: 5,
            title: { ...valueAxisStyle.title, text: 'Torque sup. (klbf·ft)' },
          },
          yaxis: {
            ...depthAxisConfig,
            showticklabels: false,
          },
          showlegend: false,
        };

        hlLayout = {
          ...baseLayout,
          margin: { l: 14, r: 14, t: vTopMargin, b: vBotMargin },
          title: showSubtitles
            ? {
                text: 'Hook Load vs MD',
                font: { size: 11.5, color: '#0b2e59', family: 'Plus Jakarta Sans, sans-serif' },
                x: 0.5,
                xanchor: 'center',
                y: 0.99,
              }
            : undefined,
          xaxis: {
            ...valueAxisStyle,
            side: 'top',
            range: varRanges.hookLoad,
            dtick: 50,
            title: { ...valueAxisStyle.title, text: 'Hook Load (klbf)' },
          },
          yaxis: {
            ...depthAxisConfig,
            showticklabels: false,
          },
          showlegend: showPlot3Legend,
          legend: {
            x: 0.97,
            y: 0.98,
            xanchor: 'right',
            yanchor: 'top',
            bgcolor: 'rgba(255,255,255,0.92)',
            bordercolor: '#cbd5e1',
            borderwidth: 1,
            font: { size: 9.5, color: '#0f172a' },
            traceorder: 'normal',
          },
        };
      } else {
        ropLayout = {
          ...baseLayout,
          margin: { l: 68, r: 22, t: showSubtitles ? 26 : 10, b: 10 },
          title: showSubtitles
            ? {
                text: 'ROP vs MD — Drilling Performance Comparison',
                font: { size: 11.5, color: '#0b2e59', family: 'Plus Jakarta Sans, sans-serif' },
                x: 0.01,
                xanchor: 'left',
                y: 0.96,
              }
            : undefined,
          xaxis: {
            ...depthAxisConfig,
            showticklabels: false,
          },
          yaxis: {
            ...valueAxisStyle,
            range: varRanges.rop,
            dtick: 10,
            title: {
              ...valueAxisStyle.title,
              text: 'ROP (ft/h)',
            },
          },
          showlegend: true,
          legend: {
            x: 0.99,
            y: 0.97,
            xanchor: 'right',
            yanchor: 'top',
            bgcolor: 'rgba(255,255,255,0.94)',
            bordercolor: '#cbd5e1',
            borderwidth: 1,
            font: { size: 11, color: '#0f172a' },
          },
        };

        tqLayout = {
          ...baseLayout,
          margin: { l: 68, r: 22, t: showSubtitles ? 24 : 8, b: 10 },
          title: showSubtitles
            ? {
                text: 'Surface Rotating Torque vs MD',
                font: { size: 11.5, color: '#0b2e59', family: 'Plus Jakarta Sans, sans-serif' },
                x: 0.01,
                xanchor: 'left',
                y: 0.96,
              }
            : undefined,
          xaxis: {
            ...depthAxisConfig,
            showticklabels: false,
          },
          yaxis: {
            ...valueAxisStyle,
            range: varRanges.torque,
            dtick: 5,
            title: {
              ...valueAxisStyle.title,
              text: 'Torque sup. rotando (klbf·ft)',
            },
          },
          showlegend: false,
        };

        hlLayout = {
          ...baseLayout,
          margin: { l: 68, r: 22, t: showSubtitles ? 24 : 8, b: 46 },
          title: showSubtitles
            ? {
                text: 'Hook Load Analysis vs MD',
                font: { size: 11.5, color: '#0b2e59', family: 'Plus Jakarta Sans, sans-serif' },
                x: 0.01,
                xanchor: 'left',
                y: 0.96,
              }
            : undefined,
          xaxis: {
            ...depthAxisConfig,
            showticklabels: true,
            title: {
              text: 'MD (ft)',
              font: {
                family: 'Plus Jakarta Sans, sans-serif',
                size: 12,
                color: '#0b2e59',
              },
              standoff: 8,
            },
          },
          yaxis: {
            ...valueAxisStyle,
            range: varRanges.hookLoad,
            dtick: 50,
            title: {
              ...valueAxisStyle.title,
              text: 'Hook Load (klbf)',
            },
          },
          showlegend: showPlot3Legend,
          legend: {
            x: 0.015,
            y: 0.97,
            xanchor: 'left',
            yanchor: 'top',
            bgcolor: 'rgba(255,255,255,0.92)',
            bordercolor: '#cbd5e1',
            borderwidth: 1,
            font: { size: 10, color: '#0f172a' },
            traceorder: 'normal',
          },
        };
      }

      Promise.all([
        Plotly.react(ropEl, ropTraces, ropLayout, plotConfig),
        Plotly.react(tqEl, torqueTraces, tqLayout, plotConfig),
        Plotly.react(hlEl, hookLoadTraces, hlLayout, plotConfig),
      ]).then(() => {
        requestAnimationFrame(() => {
          [ropEl, tqEl, hlEl].forEach((el) => Plotly.Plots.resize(el));
        });
      });
    }, [
      ropTraces,
      torqueTraces,
      hookLoadTraces,
      depthAxisConfig,
      valueAxisStyle,
      varRanges,
      showSubtitles,
      showPlot3Legend,
      activeMd,
      buildCursorShapes,
      isVertical,
    ]);

    // Attach Plotly hover, click-to-lock, double-click, and depth-axis zoom sync listeners
    useEffect(() => {
      const ropEl = ropDivRef.current as (HTMLDivElement & { on?: Function; removeAllListeners?: Function }) | null;
      const tqEl = torqueDivRef.current as (HTMLDivElement & { on?: Function; removeAllListeners?: Function }) | null;
      const hlEl = hlDivRef.current as (HTMLDivElement & { on?: Function; removeAllListeners?: Function }) | null;
      if (!ropEl || !tqEl || !hlEl) return;

      const allEls = [ropEl, tqEl, hlEl];
      const axisKey = isVertical ? 'yaxis' : 'xaxis';

      const plotlyFx = (
        Plotly as unknown as {
          Fx?: {
            hover?: (el: HTMLElement, arg: Record<string, number>) => void;
            unhover?: (el: HTMLElement) => void;
          };
        }
      ).Fx;

      const syncHoverAcross = (sourceEl: HTMLElement, depthVal: number) => {
        if (isSyncingHoverRef.current) return;
        isSyncingHoverRef.current = true;
        try {
          allEls.forEach((target) => {
            if (target !== sourceEl && typeof plotlyFx?.hover === 'function') {
              try {
                plotlyFx.hover(target, isVertical ? { yval: depthVal } : { xval: depthVal });
              } catch {
                // ignore if trace empty
              }
            }
          });
        } finally {
          isSyncingHoverRef.current = false;
        }
      };

      const clearHoverAcross = (sourceEl: HTMLElement) => {
        if (isSyncingHoverRef.current) return;
        isSyncingHoverRef.current = true;
        try {
          allEls.forEach((target) => {
            if (target !== sourceEl && typeof plotlyFx?.unhover === 'function') {
              try {
                plotlyFx.unhover(target);
              } catch {
                // ignore
              }
            }
          });
        } finally {
          isSyncingHoverRef.current = false;
        }
      };

      const relayoutAxisRange = (el: HTMLElement, range: [number, number]) => {
        const update = (isVertical ? { 'yaxis.range': range } : { 'xaxis.range': range }) as unknown as Partial<Plotly.Layout>;
        return Plotly.relayout(el, update);
      };

      const resetZoomInternal = () => {
        zoomedDepthRangeRef.current = null;
        isSyncingRelayoutRef.current = true;
        Promise.all(allEls.map((el) => relayoutAxisRange(el, defaultDepthRange))).finally(() => {
          isSyncingRelayoutRef.current = false;
        });
      };

      const handleHover = (sourceEl: HTMLElement, ev: { points?: Array<{ x?: number; y?: number }> }) => {
        const pt = ev?.points?.[0];
        const depthVal = isVertical ? pt?.y : pt?.x;
        if (typeof depthVal === 'number') {
          syncHoverAcross(sourceEl, depthVal);
          if (!isCursorLocked) {
            onHoverMd(depthVal);
          }
        }
      };

      const handleClick = (ev: { points?: Array<{ x?: number; y?: number }> }) => {
        const pt = ev?.points?.[0];
        const depthVal = isVertical ? pt?.y : pt?.x;
        if (typeof depthVal === 'number') {
          onToggleLockMd(depthVal);
        }
      };

      const handleRelayout = (sourceEl: HTMLElement, evData: Record<string, unknown>) => {
        if (isSyncingRelayoutRef.current || !evData) return;
        let newRange: [number, number] | null = null;
        if (
          typeof evData[`${axisKey}.range[0]`] === 'number' &&
          typeof evData[`${axisKey}.range[1]`] === 'number'
        ) {
          newRange = [
            evData[`${axisKey}.range[0]`] as number,
            evData[`${axisKey}.range[1]`] as number,
          ];
        } else if (evData[`${axisKey}.autorange`] === true) {
          newRange = defaultDepthRange;
          zoomedDepthRangeRef.current = null;
        }

        if (newRange) {
          if (evData[`${axisKey}.autorange`] !== true) {
            zoomedDepthRangeRef.current = newRange;
          }
          isSyncingRelayoutRef.current = true;
          Promise.all(
            allEls.filter((el) => el !== sourceEl).map((el) => relayoutAxisRange(el, newRange!))
          ).finally(() => {
            isSyncingRelayoutRef.current = false;
          });
        }
      };

      allEls.forEach((el) => {
        el.removeAllListeners?.('plotly_hover');
        el.removeAllListeners?.('plotly_unhover');
        el.removeAllListeners?.('plotly_click');
        el.removeAllListeners?.('plotly_doubleclick');
        el.removeAllListeners?.('plotly_relayout');
        el.on?.('plotly_hover', (ev: { points?: Array<{ x?: number; y?: number }> }) =>
          handleHover(el, ev)
        );
        el.on?.('plotly_unhover', () => clearHoverAcross(el));
        el.on?.('plotly_click', handleClick);
        el.on?.('plotly_doubleclick', () => {
          resetZoomInternal();
          return false;
        });
        el.on?.('plotly_relayout', (evData: Record<string, unknown>) => handleRelayout(el, evData));
      });
    }, [isCursorLocked, onHoverMd, onToggleLockMd, defaultDepthRange, isVertical]);

    useImperativeHandle(ref, () => ({
      captureChartImages: async () => {
        const opts = isVertical
          ? { format: 'png' as const, width: 420, height: 760, scale: 2 }
          : { format: 'png' as const, width: 1120, height: 300, scale: 2 };
        const hlOpts = isVertical ? opts : { ...opts, height: 330 };
        const [rop, torque, hookLoad] = await Promise.all([
          ropDivRef.current ? Plotly.toImage(ropDivRef.current, opts) : undefined,
          torqueDivRef.current ? Plotly.toImage(torqueDivRef.current, opts) : undefined,
          hlDivRef.current ? Plotly.toImage(hlDivRef.current, hlOpts) : undefined,
        ]);
        return { rop, torque, hookLoad };
      },
      downloadCompositePng: async () => {
        const opts = isVertical
          ? { format: 'png' as const, width: 420, height: 760, scale: 2 }
          : { format: 'png' as const, width: 1120, height: 300, scale: 2 };
        const hlOpts = isVertical ? opts : { ...opts, height: 330 };
        const [ropUrl, tqUrl, hlUrl] = await Promise.all([
          ropDivRef.current ? Plotly.toImage(ropDivRef.current, opts) : '',
          torqueDivRef.current ? Plotly.toImage(torqueDivRef.current, opts) : '',
          hlDivRef.current ? Plotly.toImage(hlDivRef.current, hlOpts) : '',
        ]);
        const loadImg = (src: string) =>
          new Promise<HTMLImageElement>((resolve) => {
            const img = new Image();
            img.onload = () => resolve(img);
            img.src = src;
          });
        const [i1, i2, i3] = await Promise.all([loadImg(ropUrl), loadImg(tqUrl), loadImg(hlUrl)]);
        const canvas = document.createElement('canvas');
        const headerH = 88;
        if (isVertical) {
          canvas.width = i1.width + i2.width + i3.width;
          canvas.height = headerH + Math.max(i1.height, i2.height, i3.height) + 24;
        } else {
          canvas.width = i1.width;
          canvas.height = headerH + i1.height + i2.height + i3.height + 24;
        }
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = '#0b2e59';
        ctx.font = 'bold 34px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'center';
        const titleStr =
          lineStyleConvention === 'reference_image'
            ? 'ROP, torque y Hook Load vs MD (sintético; HL: — PUW, ··· ROT, - - SOW)'
            : 'ROP, torque y Hook Load vs MD (sintético; HL: — ROT, - - PUW, ··· SOW)';
        ctx.fillText(titleStr, canvas.width / 2, 54);
        if (isVertical) {
          ctx.drawImage(i1, 0, headerH);
          ctx.drawImage(i2, i1.width, headerH);
          ctx.drawImage(i3, i1.width + i2.width, headerH);
        } else {
          ctx.drawImage(i1, 0, headerH);
          ctx.drawImage(i2, 0, headerH + i1.height);
          ctx.drawImage(i3, 0, headerH + i1.height + i2.height);
        }

        const pngData = canvas.toDataURL('image/png');
        const a = document.createElement('a');
        a.href = pngData;
        a.download = `Drilling_ROPlog_SyncCharts_${chartOrientation}_${mdStart}-${mdEnd}ft.png`;
        a.click();
      },
      resetZoom: () => {
        zoomedDepthRangeRef.current = null;
        const update = (
          isVertical ? { 'yaxis.range': defaultDepthRange } : { 'xaxis.range': defaultDepthRange }
        ) as unknown as Partial<Plotly.Layout>;
        const allEls = [ropDivRef.current, torqueDivRef.current, hlDivRef.current];
        allEls.forEach((el) => {
          if (el) Plotly.relayout(el, update);
        });
      },
    }));

    const mainTitle =
      lineStyleConvention === 'reference_image'
        ? 'ROP, torque y Hook Load vs MD (sintético; HL: — PUW, ··· ROT, - - SOW)'
        : 'ROP, torque y Hook Load vs MD (sintético; HL: — ROT, - - PUW, ··· SOW)';

    return (
      <div className="bg-white border border-slate-200 rounded-md p-4">
        {/* Main Reference Title + Quick Orientation Switch */}
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
          <div className="hidden xl:block w-[164px]" aria-hidden="true" />
          <h2 className="flex-1 text-center text-base md:text-lg font-bold text-[#0b2e59] tracking-tight">
            {mainTitle}
          </h2>
          <div
            className="inline-flex items-center p-0.5 bg-slate-100 rounded border border-slate-200 shrink-0"
            role="group"
            aria-label="Orientación de gráficos"
          >
            <button
              type="button"
              onClick={() => onChangeChartOrientation('horizontal')}
              className={`px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer ${
                chartOrientation === 'horizontal'
                  ? 'bg-white text-[#0b2e59] font-semibold shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Horizontal
            </button>
            <button
              type="button"
              onClick={() => onChangeChartOrientation('vertical')}
              className={`px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer ${
                chartOrientation === 'vertical'
                  ? 'bg-white text-[#0b2e59] font-semibold shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Vertical
            </button>
          </div>
        </div>

        {/* Synchronized Charts Container (Stacked Horizontal OR 3-Track Vertical Well Log) */}
        <div
          className={
            isVertical ? 'grid grid-cols-1 md:grid-cols-3 gap-1.5' : 'flex flex-col'
          }
        >
          <div
            ref={ropDivRef}
            className={isVertical ? 'w-full h-[640px] md:h-[680px]' : 'w-full h-[240px] md:h-[260px]'}
            aria-label="Gráfico 1: ROP vs MD"
          />
          <div
            ref={torqueDivRef}
            className={isVertical ? 'w-full h-[640px] md:h-[680px]' : 'w-full h-[225px] md:h-[245px]'}
            aria-label="Gráfico 2: Torque superficial rotando vs MD"
          />
          <div
            ref={hlDivRef}
            className={isVertical ? 'w-full h-[640px] md:h-[680px]' : 'w-full h-[265px] md:h-[285px]'}
            aria-label="Gráfico 3: Hook Load vs MD"
          />
        </div>
      </div>
    );
  }
);
