export type ScenarioId = 'B_TIPO_J' | 'E_ERD' | 'F_ALTA_DLS';

export type BHAConfigId = 'standard' | 'heavy' | 'light';

export type LineStyleConvention = 'reference_image' | 'solid_rot';

export type HookLoadCondition = 'PUW' | 'ROT' | 'SOW';

export type ChartOrientation = 'horizontal' | 'vertical';

export interface ScenarioMeta {
  id: ScenarioId;
  name: string;
  shortName: string;
  color: string;
  description: string;
}

export const SCENARIOS: Record<ScenarioId, ScenarioMeta> = {
  B_TIPO_J: {
    id: 'B_TIPO_J',
    name: 'B Tipo J',
    shortName: 'B Tipo J',
    color: '#1f77b4',
    description: 'Pozo direccional convencional tipo J · DLS controlado · fricción moderada',
  },
  E_ERD: {
    id: 'E_ERD',
    name: 'E ERD',
    shortName: 'E ERD',
    color: '#7e3896',
    description: 'Extended Reach Drilling · alto ángulo y contacto · arrastre elevado',
  },
  F_ALTA_DLS: {
    id: 'F_ALTA_DLS',
    name: 'F Alta DLS',
    shortName: 'F Alta DLS',
    color: '#f27f1b',
    description: 'Alta severidad de pata de perro (DLS) · alta fricción lateral y torque',
  },
};

export interface DrillingParams {
  mdStart: number;           // ft (0 - 12000)
  mdEnd: number;             // ft (0 - 12000)
  wobKlbf: number;           // klbf (Weight on Bit)
  rpm: number;               // rev/min
  ropCalibrationPct: number; // % (50 - 150)
  bitDiameterIn: number;     // in (e.g., 8.5, 12.25)
  pipeOdIn: number;          // in (e.g., 5.0)
  holeDiameterIn: number;    // in (e.g., 8.5)
  mwPpg: number;             // ppg (Mud Weight)
  muOpenHole: number;        // dimensionless friction coefficient (OH)
  muCasedHole: number;       // dimensionless friction coefficient (CH)
  casingShoeMd: number;      // ft
  dlsMultiplier: number;     // 0.5 - 2.0
  maxIncScale: number;       // 0.6 - 1.25 (scales scenario inclination profile)
  bhaConfig: BHAConfigId;    // 'standard' | 'heavy' | 'light'
}

export const DEFAULT_PARAMS: DrillingParams = {
  mdStart: 0,
  mdEnd: 12000,
  wobKlbf: 22,
  rpm: 110,
  ropCalibrationPct: 100,
  bitDiameterIn: 8.5,
  pipeOdIn: 5.0,
  holeDiameterIn: 8.5,
  mwPpg: 11.2,
  muOpenHole: 0.27,
  muCasedHole: 0.19,
  casingShoeMd: 4200,
  dlsMultiplier: 1.0,
  maxIncScale: 1.0,
  bhaConfig: 'standard',
};

export interface DepthRecord {
  md: number;          // ft
  tvd: number;         // ft
  rop: number;         // ft/h
  wob: number;         // klbf
  rpm: number;         // rev/min
  torque: number;      // klbf·ft (surface rotating torque)
  bitTorque: number;   // lb·ft
  hookLoadPUW: number; // klbf
  hookLoadROT: number; // klbf
  hookLoadSOW: number; // klbf
  inclination: number; // deg
  azimuth: number;     // deg
  dls: number;         // deg/100ft
  mw: number;          // ppg
  mse: number;         // psi
  doc: number;         // in/rev
  ucs: number;         // psi
  formation: string;
  bf: number;          // buoyancy factor
  isSimulated: boolean;
}

export interface SimulationResult {
  scenarios: Record<ScenarioId, DepthRecord[]>;
  buoyancyFactor: number;
  bitAreaIn2: number;
}

export type AlertCategory =
  | 'OBSERVACIÓN DE DATOS'
  | 'DESVIACIÓN DEL MODELO'
  | 'INTERPRETACIÓN DE INGENIERÍA';

export type AlertSeverity = 'info' | 'warning' | 'critical';

export interface EngineeringAlert {
  id: string;
  scenarioId: ScenarioId | 'COMPARATIVO';
  scenarioLabel: string;
  variable: 'ROP' | 'Torque' | 'Hook Load' | 'MSE / T&D';
  category: AlertCategory;
  severity: AlertSeverity;
  mdRange: string;
  title: string;
  detail: string;
}

export interface ScenarioKPIs {
  scenarioId: ScenarioId;
  avgRop: number;
  maxRop: number;
  minRop: number;
  maxTorque: number;
  avgTorque: number;
  maxHookLoadPuw: number;
  maxPuwSowDiff: number;
  avgMsePsi: number;
  bestEfficiencyInterval: { startMd: number; endMd: number; avgRop: number; avgMse: number };
  highestResistanceInterval: { startMd: number; endMd: number; maxDragKlbf: number; torqueSlope: number };
}

export interface ImportedWellDataset {
  id: string;
  name: string;
  wellType: 'Pozo Vecino' | 'Pozo Histórico' | 'Datos Medidos (CSV/Excel)';
  color: string;
  records: DepthRecord[];
}
