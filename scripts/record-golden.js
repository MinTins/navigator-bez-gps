#!/usr/bin/env node
/**
 * Перезаписує еталонні траєкторії рушія в tests/fixtures/golden-engine.json за поточним кодом.
 *
 * Початкові еталони записано з монолітного прототипу, і модульний рушій збігається з ними число в число.
 * Запускайте цей скрипт ЛИШЕ тоді, коли алгоритм змінено свідомо (нова формула, інший порядок викликів
 * генератора випадкових чисел), і додайте до коміту порівняння `npm run evaluate` до й після зміни:
 *
 *   node scripts/record-golden.js
 *
 * Сценарії (маршрут, режим, зерно, параметри) беруться з наявного файлу, змінюються лише результати.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import demos from '../src/data/demoRoutes.json' with { type: 'json' };
import { Route } from '../src/route/Route.js';
import { routeKind, lateralAccel } from '../src/core/modes.js';
import { createScenario, stepScenario, SIM_DT } from '../src/simulation/ScenarioRunner.js';

const file = new URL('../tests/fixtures/golden-engine.json', import.meta.url);
const golden = JSON.parse(readFileSync(file, 'utf8'));

function demoRoute(key, mode) {
  const d = demos[key];
  const route = new Route(d.coords, { steps: d.steps, stepsMode: d.mode, title: d.title });
  route.setProfile(routeKind(mode), lateralAccel(mode));
  return route;
}

for (const [id, g] of Object.entries(golden)) {
  const sc = g.scenario;
  const route = demoRoute(sc.route, sc.mode);
  const scenario = createScenario(route, {
    mode: sc.mode,
    seed: sc.seed,
    drConfig: sc.drConfig,
    simOptions: sc.simOptions,
  });
  const { dr, sim } = scenario;
  const traj = [];
  let nextStat = 1;
  let n = 0;
  while (sim.s < route.length - 0.5 && sim.t < 4000) {
    stepScenario(scenario, SIM_DT);
    if (sim.t >= nextStat) {
      nextStat++;
      n++;
      if (n % 10 === 0) traj.push([dr.sEst, dr.sStd, sim.s]);
    }
  }
  const changed = sim.t !== g.simT || dr.stepCount !== g.steps || traj.length !== g.traj.length;
  golden[id] = { scenario: sc, simT: sim.t, steps: dr.stepCount, resamples: dr.cloud.resampleCount, traj };
  console.log(`${id}: ${traj.length} точок${changed ? ' (змінилося)' : ''}`);
}

writeFileSync(file, JSON.stringify(golden));
console.log('Записано', file.pathname);
