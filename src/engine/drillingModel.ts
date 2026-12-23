import {
  BHAConfigId,
  DepthRecord,
  DrillingParams,
  ScenarioId,
  SimulationResult,
} from '../types/drilling';

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

/**
 * Deterministic pseudo-harmonic noise for realistic geological heterogeneity
 * and drilling bit-rock interaction without random flicker on UI updates.
 */
function deterministicHash(md: number, seed: number): number {
  const x = Math.sin(md * 0.0173 + seed * 12.9898) * 43758.5453;
  return x - Math.floor(x);
}

function smoothStep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(1e-6, edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

/**
 * BHA weight and length properties by selected configuration.
 */
function getBhaProperties(config: BHAConfigId): {
  lengthFt: number;
  bhaWeightLbFt: number;
  hwdpLengthFt: number;
  hwdpWeightLbFt: number;
  dpWeightLbFt: number;
  toolJointRadiusFt: number;
} {
  switch (config) {
    case 'heavy':
      return {
        lengthFt: 850,
        bhaWeightLbFt: 112,
        hwdpLengthFt: 900,
        hwdpWeightLbFt: 52,
        dpWeightLbFt: 22.8,
        toolJointRadiusFt: 0.285,
      };
    case 'light':
      return {
        lengthFt: 450,
        bhaWeightLbFt: 64,
        hwdpLengthFt: 500,
        hwdpWeightLbFt: 42,
        dpWeightLbFt: 19.8,
        toolJointRadiusFt: 0.258,
      };
    case 'standard':
    default:
      return {
        lengthFt: 600,
        bhaWeightLbFt: 82,
        hwdpLengthFt: 650,
        hwdpWeightLbFt: 49.3,
        dpWeightLbFt: 21.8,
        toolJointRadiusFt: 0.275,
      };
  }
}

interface TrajectoryNode {
  md: number;
  incDeg: number;
  azmDeg: number;
  dlsDeg100: number;
  tvd: number;
}

/**
 * Generates well trajectory (Minimum Curvature TVD & DLS) for each scenario.
 * Scaled cleanly by user dlsMultiplier and maxIncScale.
 */
function buildTrajectory(
  scenario: ScenarioId,
  params: DrillingParams,
  stepFt = 100
): TrajectoryNode[] {
  const nodes: TrajectoryNode[] = [];
  const dlsScale = params.dlsMultiplier;
  const incScale = params.maxIncScale;

  let prevTvd = 0;
  let prevIncRad = 0;
  let prevAzmRad = 0;

  // Start at 150 ft (surface conductor) up to 12,000 ft (and align nicely to 12,000 ft)
  const depths: number[] = [];
  for (let md = 150; md <= 12000; md += stepFt) {
    depths.push(md);
  }
  if (depths[depths.length - 1] !== 12000) {
    depths.push(12000);
  }

  for (let idx = 0; idx < depths.length; idx++) {
    const md = depths[idx];
    let incDeg = 0;
    let azmDeg = 35;

    if (scenario === 'B_TIPO_J') {
      // Conventional J-Type: vertical to 1800 ft, build 1800-4600 ft to ~38 deg, hold tangent
      const targetInc = clamp(38.5 * incScale, 5, 68);
      if (md <= 1800) {
        incDeg = 0.4 * (md / 1800);
        azmDeg = 35;
      } else if (md <= 4600) {
        const frac = smoothStep(1800, 4600, md);
        incDeg = 0.4 + frac * (targetInc - 0.4);
        azmDeg = 35 + frac * 14 * dlsScale;
      } else {
        incDeg = targetInc + 1.2 * Math.sin((md - 4600) * 0.0012);
        azmDeg = 35 + 14 * dlsScale + 2.5 * Math.sin((md - 4600) * 0.0015);
      }
    } else if (scenario === 'E_ERD') {
      // Extended Reach Drilling: vertical to 1500 ft, aggressive build to 76-81 deg, long high-angle reach
      const targetInc = clamp(76.5 * incScale, 25, 89);
      if (md <= 1500) {
        incDeg = 0.5 * (md / 1500);
        azmDeg = 110;
      } else if (md <= 4300) {
        const frac = smoothStep(1500, 4300, md);
        incDeg = 0.5 + frac * (targetInc - 0.5);
        azmDeg = 110 + frac * 18 * dlsScale;
      } else {
        const lateBuild = smoothStep(4300, 12000, md) * 3.5;
        incDeg = clamp(targetInc + lateBuild + 0.8 * Math.sin((md - 4300) * 0.0011), 20, 89.5);
        azmDeg = 110 + 18 * dlsScale + 4.5 * Math.sin((md - 4300) * 0.0009);
      }
    } else {
      // F_ALTA_DLS: High Dogleg Severity with aggressive turn + mid-hole dogleg zone (6200-8000 ft)
      const baseInc = clamp(61.0 * incScale, 15, 82);
      if (md <= 1400) {
        incDeg = 0.6 * (md / 1400);
        azmDeg = 60;
      } else if (md <= 4000) {
        const frac = smoothStep(1400, 4000, md);
        incDeg = 0.6 + frac * (baseInc - 0.6) + 2.8 * dlsScale * Math.sin((md - 1400) * 0.0045);
        azmDeg = 60 + frac * 52 * dlsScale;
      } else {
        // Prominent dogleg severity zone around 6200-8000 ft (torque & HL inflection)
        const doglegWave =
          md >= 6000 && md <= 8200
            ? 8.5 * dlsScale * Math.sin(((md - 6000) / 2200) * Math.PI * 2.2)
            : 2.5 * dlsScale * Math.sin((md - 4000) * 0.0032);
        const azmTurn =
          md >= 6200 && md <= 8400
            ? 38 * dlsScale * smoothStep(6200, 7800, md)
            : md > 8400
            ? 38 * dlsScale + 8 * dlsScale * Math.sin((md - 8400) * 0.0022)
            : 0;
        incDeg = clamp(baseInc + doglegWave + (md - 4000) * 0.0005, 12, 85);
        azmDeg = 60 + 52 * dlsScale + azmTurn;
      }
    }

    const incRad = incDeg * DEG2RAD;
    const azmRad = azmDeg * DEG2RAD;

    if (idx === 0) {
      prevTvd = md;
      prevIncRad = incRad;
      prevAzmRad = azmRad;
      nodes.push({
        md,
        incDeg,
        azmDeg,
        dlsDeg100: 0,
        tvd: prevTvd,
      });
      continue;
    }

    const dMd = md - depths[idx - 1];
    const cosDl = clamp(
      Math.cos(incRad - prevIncRad) -
        Math.sin(prevIncRad) * Math.sin(incRad) * (1 - Math.cos(azmRad - prevAzmRad)),
      -1,
      1
    );
    const dlRad = Math.acos(cosDl);
    const rf = dlRad > 1e-5 ? (2 / dlRad) * Math.tan(dlRad / 2) : 1.0;
    const dTvd = 0.5 * dMd * (Math.cos(prevIncRad) + Math.cos(incRad)) * rf;
    const tvd = prevTvd + dTvd;

    // Raw geometric DLS in deg/100ft scaled by scenario baseline tortuosity
    let dlsDeg100 = (dlRad * RAD2DEG * 100) / dMd;
    if (scenario === 'F_ALTA_DLS' && md > 1400) {
      // Micro-tortuosity / localized spiralling common in high-DLS intervals
      const spiral = md >= 6200 && md <= 7800 ? 3.2 * dlsScale : 1.75 * dlsScale;
      dlsDeg100 = Math.max(dlsDeg100, spiral * (0.85 + 0.3 * deterministicHash(md, 91)));
    } else if (scenario === 'E_ERD' && md > 1500 && md <= 4300) {
      dlsDeg100 = Math.max(dlsDeg100, 2.2 * dlsScale);
    }

    nodes.push({
      md,
      incDeg,
      azmDeg,
      dlsDeg100,
      tvd,
    });

    prevTvd = tvd;
    prevIncRad = incRad;
    prevAzmRad = azmRad;
  }

  return nodes;
}

/**
 * Lithology & formation UCS profile vs MD (consistent geological column across wells).
 */
function getFormationAtMd(md: number): {
  name: string;
  ucsPsi: number;
  baseDrillability: number;
} {
  if (md < 1600) {
    return { name: 'Lutita Somera / Arena Terciaria', ucsPsi: 5800, baseDrillability: 34 };
  }
  if (md < 4050) {
    return { name: 'Caliza / Lutita Compactada', ucsPsi: 9400, baseDrillability: 21 };
  }
  if (md < 5650) {
    return { name: 'Arenisca Reservorio Superior', ucsPsi: 3900, baseDrillability: 58 };
  }
  if (md < 7800) {
    return { name: 'Dolomita / Caliza Densa', ucsPsi: 8600, baseDrillability: 31 };
  }
  if (md < 9250) {
    return { name: 'Arenisca Productora Inferior', ucsPsi: 4200, baseDrillability: 57 };
  }
  return { name: 'Lutita Profunda Sobrepresionada', ucsPsi: 11800, baseDrillability: 20 };
}

/**
 * Computes ROP & MSE from physical drilling parameters (WOB, RPM, Bit Area, Bit Torque, UCS, DLS, MW).
 * Formula: MSE (psi) = (WOB_lbf / A) + (120 * PI * RPM * T_bit_lbft) / (A * ROP)
 */
function computeRopAndMse(
  scenario: ScenarioId,
  node: TrajectoryNode,
  params: DrillingParams,
  bitAreaIn2: number
): {
  rop: number;
  mse: number;
  doc: number;
  bitTorqueLbFt: number;
  ucs: number;
  formation: string;
} {
  const md = node.md;
  const fm = getFormationAtMd(md);

  // Reference operating baseline: WOB=22 klbf, RPM=110, MW=11.2 ppg
  const wobFactor = Math.pow(params.wobKlbf / 22.0, 0.72);
  const rpmFactor = Math.pow(params.rpm / 110.0, 0.58);
  const mwOverbalanceFactor = clamp(1 - (params.mwPpg - 11.2) * 0.032, 0.72, 1.18);
  const bitSizeFactor = Math.pow(8.5 / params.bitDiameterIn, 0.45);
  const calFactor = params.ropCalibrationPct / 100.0;

  // Deterministic rock heterogeneity & bit-rock vibration
  const h1 = deterministicHash(md, scenario === 'B_TIPO_J' ? 11 : scenario === 'E_ERD' ? 23 : 37);
  const h2 = deterministicHash(md, 53);

  // Base lithology curve shape matching the geological intervals
  let ropBase = fm.baseDrillability;

  // Smooth transitions + realistic geological peaks around 5050 ft & 8550 ft
  const peak1 = 28 * Math.exp(-Math.pow((md - 5080) / 580, 2));
  const peak2 = 31 * Math.exp(-Math.pow((md - 8560) / 480, 2));
  const lateDecay = md > 9200 ? smoothStep(9200, 12000, md) * 8.5 : 0;

  if (md >= 4050 && md <= 5650) {
    ropBase = 34 + peak1;
  } else if (md >= 7800 && md <= 9300) {
    ropBase = 29 + peak2;
  } else if (md > 5650 && md < 7800) {
    ropBase = 32 - 3.5 * Math.sin(((md - 5650) / 2150) * Math.PI);
  } else if (md >= 9300) {
    ropBase = 26 - lateDecay;
  }

  // Scenario-specific mechanical drilling dynamics (weight transfer, sliding vs rotating, stick-slip)
  if (scenario === 'B_TIPO_J') {
    if (md < 1650) {
      ropBase = 33 + (h1 - 0.45) * 11;
    } else if (md >= 1650 && md < 4050) {
      // Build section: intermittent motor sliding / hard stringers
      const isStringer = h1 < 0.28;
      ropBase = isStringer ? 16 + h2 * 5 : 37 + (h1 - 0.5) * 18;
    } else {
      ropBase += (h1 - 0.5) * 9.5;
    }
  } else if (scenario === 'E_ERD') {
    if (md < 1650) {
      ropBase = 34 + (h1 - 0.4) * 10;
    } else if (md >= 1650 && md < 4050) {
      // Directional build sliding mode in ERD: sustained lower ROP due to friction & weight transfer loss
      const frictionPenalty = clamp(1 - (params.muOpenHole - 0.27) * 0.8, 0.7, 1.25);
      ropBase = (16.8 + (h1 - 0.5) * 4.8) * frictionPenalty;
    } else if (md >= 4050 && md < 5650) {
      ropBase = 33 + peak1 * 0.85 + (h1 - 0.5) * 6;
    } else if (md >= 7800 && md <= 9200) {
      ropBase = 28 + peak2 * 0.96 + (h1 - 0.5) * 10;
    } else {
      ropBase = ropBase * 0.92 + (h1 - 0.5) * 7.5;
    }
  } else {
    // F_ALTA_DLS: severe dogleg stick-slip & toolface control drops
    if (md < 1650) {
      ropBase = 33 + (h1 - 0.45) * 10;
    } else if (md >= 1650 && md < 4050) {
      // High DLS build zone: erratic stick-slip oscillations between 13 and 43 ft/h
      if (md < 2650) {
        ropBase = 16.5 + (h1 - 0.5) * 4.5;
      } else {
        ropBase = h1 > 0.42 ? 33 + h2 * 11 : 14.5 + h2 * 4.5;
      }
    } else if (md >= 4050 && md < 5650) {
      // Brief stick-slip drops inside reservoir sand
      const slipDrop = md >= 4550 && md <= 4900 && h1 < 0.6 ? -24 : 0;
      ropBase = 34 + peak1 + slipDrop + (h2 - 0.5) * 9;
    } else if (md >= 5900 && md < 7800) {
      // Severe dogleg & hard formation interaction: abrupt drop to 12-17 ft/h
      const briefSpike = md >= 6800 && md <= 7000 ? 14 : 0;
      ropBase = 14.0 + briefSpike + (h1 - 0.5) * 3.8;
    } else if (md >= 7800 && md < 9150) {
      const slipDrop = md >= 8350 && md <= 8460 ? -25 : 0;
      ropBase = 30 + peak2 * 0.95 + slipDrop + (h1 - 0.5) * 8;
    } else {
      // Deep high-DLS restricted zone
      const deepDrop = h1 < 0.3 ? -7 : 0;
      ropBase = 17.5 + deepDrop + (h2 - 0.5) * 7.5;
    }
  }

  // DLS weight-transfer attenuation when user adjusts DLS multiplier above 1.0
  const dlsPenalty =
    scenario === 'F_ALTA_DLS'
      ? clamp(1 - (params.dlsMultiplier - 1.0) * 0.18, 0.62, 1.25)
      : clamp(1 - (params.dlsMultiplier - 1.0) * 0.08, 0.78, 1.15);

  const rop = clamp(
    ropBase * wobFactor * rpmFactor * mwOverbalanceFactor * bitSizeFactor * dlsPenalty * calFactor,
    4.5,
    110
  );

  // Bit torque (lb·ft) proportional to WOB, bit diameter, and rock resistance
  // Smooth engagement ramp from surface conductor (150 ft) into consolidated rock (>1600 ft)
  const shallowEngagement = smoothStep(150, 2200, md);
  const bitAggressiveness = 0.22 + 0.08 * (fm.ucsPsi / 10000);
  const rawBitTorqueLbFt =
    (params.wobKlbf * 1000 * (params.bitDiameterIn / 12) * bitAggressiveness) / 3.0;
  const bitTorqueLbFt = rawBitTorqueLbFt * (0.04 + 0.96 * shallowEngagement);

  // Depth of Cut (in/rev) = (ROP ft/hr * 12 in/ft) / (60 min/hr * RPM) = ROP / (5 * RPM)
  const doc = rop / (5 * Math.max(1, params.rpm));

  // Mechanical Specific Energy (psi):
  // MSE = (WOB_lbf / A_in2) + (120 * PI * RPM * T_bit_lbft) / (A_in2 * ROP_ft_hr)
  const axialTerm = (params.wobKlbf * 1000) / bitAreaIn2;
  const rotaryTerm = (120 * Math.PI * params.rpm * Math.max(150, bitTorqueLbFt)) / (bitAreaIn2 * Math.max(1, rop));
  const mse = axialTerm + rotaryTerm;

  return {
    rop,
    mse,
    doc,
    bitTorqueLbFt,
    ucs: fm.ucsPsi,
    formation: fm.name,
  };
}

/**
 * Runs the full segmented Johancsik Torque & Drag + MSE/ROP simulation for one scenario.
 */
function simulateScenario(scenario: ScenarioId, params: DrillingParams): DepthRecord[] {
  const nodes = buildTrajectory(scenario, params, 100);
  const bha = getBhaProperties(params.bhaConfig);
  const bf = 1 - params.mwPpg / 65.5;
  const bitAreaIn2 = Math.PI * Math.pow(params.bitDiameterIn / 2, 2);

  // Effective tool-joint radius in ft adjusted for pipe OD and hole clearance effects
  const rEffFt =
    bha.toolJointRadiusFt * (params.pipeOdIn / 5.0) * (0.94 + 0.06 * (8.5 / params.holeDiameterIn));

  const records: DepthRecord[] = [];

  for (let bitIdx = 0; bitIdx < nodes.length; bitIdx++) {
    const bitNode = nodes[bitIdx];
    const bitMd = bitNode.md;

    const { rop, mse, doc, bitTorqueLbFt, ucs, formation } = computeRopAndMse(
      scenario,
      bitNode,
      params,
      bitAreaIn2
    );

    let tPuw = 0; // lbf
    let tRot = 0; // lbf
    let tSow = 0; // lbf
    let torqueRotLbFt = bitTorqueLbFt; // lb·ft

    for (let i = bitIdx; i >= 1; i--) {
      const bot = nodes[i];
      const top = nodes[i - 1];
      const dL = bot.md - top.md;
      const distFromBit = bitMd - (bot.md + top.md) * 0.5;

      // Determine string component linear weight (air lb/ft)
      let wAirLbFt = bha.dpWeightLbFt;
      let localRadiusFt = rEffFt;
      if (distFromBit <= bha.lengthFt) {
        wAirLbFt = bha.bhaWeightLbFt;
        localRadiusFt = rEffFt * 1.12;
      } else if (distFromBit <= bha.lengthFt + bha.hwdpLengthFt) {
        wAirLbFt = bha.hwdpWeightLbFt;
        localRadiusFt = rEffFt * 1.04;
      }

      const wBuoyed = wAirLbFt * dL * bf; // lbf

      // Cased hole vs Open hole friction coefficient
      const segMidMd = (bot.md + top.md) * 0.5;
      const baseMu = segMidMd <= params.casingShoeMd ? params.muCasedHole : params.muOpenHole;

      // Additional tortuosity / wall-contact friction in high-DLS open-hole zones
      const dlsContactBoost =
        segMidMd > params.casingShoeMd
          ? 1 + clamp((bot.dlsDeg100 - 1.2) * 0.06, 0, 0.45)
          : 1.0;
      const mu = baseMu * dlsContactBoost;

      const inc1 = top.incDeg * DEG2RAD;
      const inc2 = bot.incDeg * DEG2RAD;
      const incAvg = 0.5 * (inc1 + inc2);
      const dInc = inc2 - inc1;
      let dAzm = (bot.azmDeg - top.azmDeg) * DEG2RAD;

      // Micro-dogleg azimuth tortuosity contribution in high-DLS intervals
      if (scenario === 'F_ALTA_DLS' && segMidMd > 1400) {
        const extraDl = bot.dlsDeg100 * dL * 0.01 * DEG2RAD * 0.65;
        dAzm = Math.sign(dAzm || 1) * Math.hypot(dAzm, extraDl / Math.max(0.15, Math.sin(incAvg)));
      }

      // Normal force N_i for each movement state (Johancsik soft-string)
      const calcNormal = (tensionBot: number) => {
        const lat = tensionBot * dAzm * Math.sin(incAvg);
        const vert = tensionBot * dInc + wBuoyed * Math.sin(incAvg);
        return Math.hypot(lat, vert);
      };

      const nPuw = calcNormal(tPuw);
      const nRot = calcNormal(tRot);
      const nSow = calcNormal(Math.max(0, tSow));

      const axialGravity = wBuoyed * Math.cos(incAvg);

      // Scenario-calibrated drag & torque sensitivity reflecting pipe stiffness/contact length
      const dragCoeff =
        scenario === 'F_ALTA_DLS'
          ? mu * 1.17
          : scenario === 'B_TIPO_J'
          ? mu * 1.32
          : mu * 1.24;

      // Update axial tensions
      tPuw = tPuw + axialGravity + dragCoeff * nPuw;
      tRot = tRot + axialGravity;
      tSow = Math.max(-8000, tSow + axialGravity - dragCoeff * 1.04 * nSow);

      // Surface rotating torque increment: dT = mu * N_rot * r_tooljoint
      const torqueFactor =
        scenario === 'F_ALTA_DLS'
          ? 1.04 + 0.025 * Math.min(bot.dlsDeg100, 6)
          : scenario === 'B_TIPO_J'
          ? 1.12
          : 1.08;
      torqueRotLbFt += mu * nRot * localRadiusFt * torqueFactor;
    }

    // Travelling block / kelly / top-drive tare weight (~12 klbf at 150 ft)
    const blockTareKlbf = 12.0;

    records.push({
      md: bitMd,
      tvd: Number(bitNode.tvd.toFixed(1)),
      rop: Number(rop.toFixed(2)),
      wob: params.wobKlbf,
      rpm: params.rpm,
      torque: Number((torqueRotLbFt / 1000).toFixed(3)),
      bitTorque: Number(bitTorqueLbFt.toFixed(1)),
      hookLoadPUW: Number((tPuw / 1000 + blockTareKlbf).toFixed(2)),
      hookLoadROT: Number((tRot / 1000 + blockTareKlbf).toFixed(2)),
      hookLoadSOW: Number((Math.max(0, tSow) / 1000 + blockTareKlbf).toFixed(2)),
      inclination: Number(bitNode.incDeg.toFixed(2)),
      azimuth: Number(bitNode.azmDeg.toFixed(2)),
      dls: Number(bitNode.dlsDeg100.toFixed(2)),
      mw: params.mwPpg,
      mse: Number(mse.toFixed(0)),
      doc: Number(doc.toFixed(4)),
      ucs: ucs,
      formation,
      bf: Number(bf.toFixed(4)),
      isSimulated: true,
    });
  }

  return records;
}

export function runDrillingSimulation(params: DrillingParams): SimulationResult {
  const bf = 1 - params.mwPpg / 65.5;
  const bitAreaIn2 = Math.PI * Math.pow(params.bitDiameterIn / 2, 2);

  return {
    scenarios: {
      B_TIPO_J: simulateScenario('B_TIPO_J', params),
      E_ERD: simulateScenario('E_ERD', params),
      F_ALTA_DLS: simulateScenario('F_ALTA_DLS', params),
    },
    buoyancyFactor: Number(bf.toFixed(4)),
    bitAreaIn2: Number(bitAreaIn2.toFixed(2)),
  };
}
