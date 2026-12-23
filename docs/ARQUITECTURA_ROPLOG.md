# Arquitectura Técnica — Drilling ROPlog c.a. (`app.html`)

**Versión de aplicación:** `2.4.0` · **Esquema arquitectónico:** `2.0.0` · **Fecha:** `2026-12-22`

---

## 1. Resumen Ejecutivo

`app.html` (`~61,600` líneas, `~3.46 MB`) opera como plataforma autocontenida de monitoreo, análisis y simulación de perforación con 10 pestañas principales (`charts`, `multitrack`, `phasemt`, `crossplots`, `kpi`, `wellbore`, `comparison`, `table`, `alerts`, `hub`), 19 pozos configurados (incluyendo 7 pozos Demo y pozos de Norte de Monagas), 129 parámetros en catálogo (`PARAM_CATALOG`), 4 escenarios físicos (`B_TIPO_J`, `E_ERD`, `F_ALTA_DLS`, `S_PERFIL`) y 100 % de tokens visuales centralizados en `/* === THEME-TOKENS === */` (`0` hexadecimales literales en CSS fuera de dicho bloque).

En esta evolución arquitectónica **no se reescribió la aplicación ni se alteró el diseño visual ni las fórmulas físicas**: se fortaleció la gobernanza modular, la trazabilidad de versiones, los contratos de datos, la seguridad de importación, el reporte de errores del bus de eventos y la auditoría integral de las 10 pestañas.

---

## 2. Arquitectura por Dominios (7) y Capas (6)

```text
[L1 PRESENTACIÓN]   Dashboard · Multi-Track · PhaseMultiTrack · Wellbore Schematic
                    Crossplots · DrillingKPI · HubControl · CursorPrecisionSystem
                                      │
[L2 APLICACIÓN]     STORE · GlobalEventBus · SIM (Simulación Tiempo Real)
                                      │
[L3 DATOS]          GlobalDataManager · WELLS_CRUD · PHASE_ENGINE · TRACES_CATALOG
                    WITS0_WORKER · GATEWAY_CLIENT · Adaptadores (8)
                                      │
[L4 CÁLCULO]        CALC (puro) · DrillingPhysicsEngine · EngineeringFormulaRegistry
                                      │
[L5 ANALÍTICA]      AnalyticsEngine · ROBUST_STATS
                                      │
[L6 PERSISTENCIA]   UnifiedPersistenceDriver (IndexedDB + fallback localStorage)
```

| Dominio | Módulos Registrados (`ArchitectureRegistry`) | Responsabilidad |
|---|---|---|
| `CORE` | `STORE`, `GlobalEventBus`, `UnifiedPersistenceDriver`, `CursorPrecisionSystem` | Estado, pub/sub con guardia de ciclos, persistencia y UX transversal |
| `WELL_MANAGEMENT` | `WELLS_CRUD`, `PHASE_ENGINE` | Pozos Demo/históricos/objetivo, fases, zapatas y revestidores |
| `DATA_ENGINE` | `GlobalDataManager`, `TRACES_CATALOG` | Fuente única de verdad, catálogo de 129+ curvas y unidades |
| `DRILLING_ENGINEERING` | `CALC`, `DrillingPhysicsEngine`, `AnalyticsEngine`, `ROBUST_STATS` | MSE, DOC, T&D Johancsik, `S_PERFIL`, KPIs, alertas y estadística |
| `SIMULATION_ENGINE` | `SIM` | Stream en tiempo real, estados operacionales y reproducción |
| `INTEGRATION_ENGINE` | `WITS0_WORKER`, `GATEWAY_CLIENT` | Conectores WITS0, WSS y REST con validación TLS |
| `VISUALIZATION_ENGINE` | `Dashboard`, `Multi-Track`, `PhaseMultiTrack`, `Wellbore Schematic`, `Crossplots`, `DrillingKPI`, `HubControl` | Renderizado selectivo y sincronización visual |

> Inspección programática en tiempo de ejecución disponible vía `window.ROPLOG_ARCH` (fachada de solo lectura para diagnóstico y futura extracción multiarchivo).

---

## 3. Flujo de Datos y Contrato Canónico

```text
Adquisición → Validación → Normalización → Almacenamiento → Cálculo → Visualización
```

**Adaptadores registrados (8):** `SIMULATION`, `MANUAL`, `CSV`, `EXCEL`, `LAS`, `WITS0`, `WITSML`, `API`.

**Envoltorio canónico (`ArchitectureRegistry.normalizeDataRecord`):**
`wellId`, `projectId`, `phaseId`, `trackId`, `curveId`, `timestamp`, `md`, `tvd`, `variable`, `value`, `unit`, `source`, `validationStatus`.

**Control de calidad de stream (`ArchitectureRegistry.validateStreamBatch`):** detecta duplicados, registros fuera de secuencia MD, valores faltantes (`MISSING_VALUE`) y valores no finitos (`NON_FINITE_VALUE` / `INVALID_MD`).

**Rebanadas de estado de solo lectura (`ArchitectureRegistry.getStateSlices`):** `global`, `project`, `well`, `phase`, `chart`, `curve`, `simulation`, `connection`.

---

## 4. Matriz de Evaluación Arquitectónica (Evidencia Medida)

| Criterio | Estado Inicial | Hallazgo / Brecha | Criticidad | Mejora Aplicada | Estado Posterior / Prueba |
|---|---|---|---|---|---|
| Modularidad (Dominios) | 11 módulos sin dominio/versión | Módulos clave sin registrar ni dependencias | Media | Registro de 22 módulos en 7 dominios con `dependencies` | `7/7` dominios, `22` módulos, `0` ciclos |
| Auditoría de Pestañas | `tabIds` con 8 pestañas | Check A fallaba por omitir `crossplots` y `kpi` | Alta | Actualización a 10 pestañas + Check G de gobernanza | `tabIds` = 10 pestañas activas |
| Manejo de Errores (Bus) | Errores silenciados en `GlobalEventBus` | Fallos de suscriptores no llegaban a `GlobalErrorHandler` | Media | Enrutamiento a `GlobalErrorHandler.capture` + `getMetrics()` | Prueba VM: captura `+1` error verificado |
| Validación JSON / Seguridad | 3 `JSON.parse` sin guardia local | Riesgo de crash o claves `__proto__` en JSON importado | Media | `try/catch` + `stripProto` en `DataFileParser` y Hub | `csvSafe`, `blockLocal`, `blockHttp`, `allowWss` OK |
| Integridad de Datos / Stream | Sin envoltorio unificado de stream | Diferentes adaptadores sin contrato común | Media | `normalizeDataRecord`, `validateStreamBatch`, 8 adaptadores | Duplicados y nulos detectados (`OK`) |
| Estabilidad Física | 4 escenarios (`B_TIPO_J`, `E_ERD`, `F_ALTA_DLS`, `S_PERFIL`) | Riesgo de regresión en refactorización | Crítica | Cero alteración a `CALC` y `DrillingPhysicsEngine` | **4/4 coincidencia exacta** vs línea base (`8/8` fórmulas) |
| Integridad Visual / CSS | `THEME-TOKENS` centralizado | Prevenir colores literales fuera de tokens | Media | Sin cambios visuales ni hexadecimales nuevos | `0` hex literales en CSS fuera de `THEME-TOKENS` |
| Integridad de Pozos | 19 pozos configurados | Asegurar TD válido en todos | Alta | Validación en `evaluateQuality()` | `19/19` pozos con TD válido |
| Rendimiento Simulación | 4 escenarios a 13,000 ft: `134 ms` (base) | Vigilar overhead de arquitectura | Media | Sin sobrecarga en rutas calientes de cálculo | Verificado vía Node VM |

---

## 5. Guías Rápidas de Mantenimiento y Evolución

### Agregar un nuevo módulo
```js
window.ROPLOG_ARCH.registerModule({
  id: 'MiModulo',
  name: 'Descripción Funcional',
  domain: 'DRILLING_ENGINEERING', // uno de los 7 dominios
  version: '1.0.0',
  layer: 'L5_ANALYTICS',
  dependencies: ['CALC', 'GlobalDataManager'],
  subscribesTo: ['rop', 'wob'],
  provides: ['MiCalculo'],
  render: () => {},
});
```
Luego verifique `window.ROPLOG_ARCH.getQualityReport()` para confirmar `circularDependencies === 0`.

### Agregar una nueva fuente / adaptador de datos
```js
window.ROPLOG_ARCH.registerAdapter({
  id: 'WITSML_V2',
  label: 'WITSML 2.0 Energistics',
  protocol: 'WSS/ETP',
  normalize: (row, ctx) => window.ROPLOG_ARCH.normalizeRecord(row, { ...ctx, source: 'WITSML_V2' }),
});
```

### Agregar un nuevo pozo o escenario
- **Pozos Demo / Offset:** añádalo en `CONFIG.OFFSETS_MON` o en `WELLS_CRUD.ensureDemoAndMonagasWells()`, y valide `wellsValidTd === wellsTotal`.
- **Curvas:** defina metadatos y unidad en `CONFIG.PARAM_CATALOG` / `UNITS_MAP` y enlace con `TRACES_CATALOG`.
- **Fórmulas matemáticas:** declare entradas, unidades, ecuación y `validateDimensionalConsistency()` en `EngineeringFormulaRegistry`.

### Hoja de Ruta hacia Arquitectura Multiarchivo (Opcional)
Los dominios ya están delimitados para permitir una extracción progresiva sin reescritura:
1. `styles.css` ← bloque `<style>` (`THEME-TOKENS` + componentes).
2. `core.js` ← `SecurityGuard`, `GlobalErrorHandler`, `ArchitectureRegistry`, `GlobalEventBus`, `UnifiedPersistenceDriver`.
3. `state-manager.js` ← `STORE` y `getStateSlices()`.
4. `well-management.js` ← `WELLS_CRUD`, `PHASE_ENGINE`.
5. `data-engine.js` ← `DATA`, `GlobalDataManager`, `DataFileParser`, `TRACES_CATALOG`, `SYNTH_PARAMS`.
6. `drilling-engineering.js` ← `CALC`, `EngineeringFormulaRegistry`, `DrillingPhysicsEngine`, `AnalyticsEngine`, `ROBUST_STATS`.
7. `simulation-engine.js` ← `SIM_MODELS`, `SIM`, `SIM_UI`.
8. `integrations.js` ← `WITS0_WORKER`, `REALTIME_DATASOURCE`, `GATEWAY_CLIENT`.
9. `visualization-engine.js` ← `CHART`, `MultiTrack*`, `PhaseMt*`, `Wellbore*`, `CROSSPLOT*`, `KPI*`, `HubController`, `CursorPrecisionSystem`.
10. `index.html` ← estructura HTML + carga ordenada de módulos.

---

## 6. Seguridad y Confiabilidad Verificadas
- Cero uso de `eval`, `new Function`, `window.alert/confirm/prompt`, `window.open`, `javascript:` o manejadores HTML en línea (`onclick=`, etc.).
- `SecurityGuard.csvSafeCell` neutraliza inyección de fórmulas en CSV/Excel.
- `SecurityGuard.validateTelemetryEndpoint` exige `wss://`/`https://` y bloquea hosts locales/privados.
- `DataFileParser.readStructuredFile` valida extensión, tamaño (≤ 25 MB), sintaxis JSON y elimina claves de polución de prototipo.
- Credenciales de sesión en `GATEWAY_CLIENT` permanecen estrictamente en memoria (nunca en `localStorage` ni embebidas en `app.html`).
