#!/usr/bin/env node
/**
 * Оцінювання точності алгоритму на симуляції: для кожного демо-маршруту й режиму прогоняє кілька зерен
 * (випадкових реалізацій шуму) та порівнює повний алгоритм із «базовим» без корекції за поворотами й компасом.
 *
 *   npm run evaluate                 таблиця Markdown
 *   npm run evaluate -- --seeds 10   більше зерен
 *   npm run evaluate -- --json       результат у JSON
 */
import demos from '../src/data/demoRoutes.json' with { type: 'json' };
import { Route } from '../src/route/Route.js';
import { routeKind, lateralAccel } from '../src/core/modes.js';
import { runScenario } from '../src/simulation/ScenarioRunner.js';

const args = process.argv.slice(2);
const seedCount = Number(args[args.indexOf('--seeds') + 1]) || 5;
const asJson = args.includes('--json');

const CASES = [
  { route: 'foot_b', mode: 'walk', label: 'Пішки, центр міста' },
  { route: 'car_a', mode: 'car', label: 'Авто, маршрут A' },
  { route: 'car_b', mode: 'car', label: 'Авто, маршрут B' },
  { route: 'car_a', mode: 'bike', label: 'Вело, маршрут A' },
  { route: 'car_a', mode: 'moto', label: 'Мото, маршрут A' },
];

const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const fmt = (x) => x.toFixed(1);

function buildRoute(key, mode) {
  const d = demos[key];
  const route = new Route(d.coords, { steps: d.steps, stepsMode: d.mode, title: d.title });
  route.setProfile(routeKind(mode), lateralAccel(mode));
  return route;
}

const rows = [];
for (const c of CASES) {
  const full = [];
  const base = [];
  for (let seed = 1; seed <= seedCount; seed++) {
    const route = buildRoute(c.route, c.mode);
    full.push(runScenario(route, { mode: c.mode, seed }));
    base.push(
      runScenario(buildRoute(c.route, c.mode), {
        mode: c.mode,
        seed,
        drConfig: { turnCorr: false, compass: false },
      }),
    );
  }
  rows.push({
    ...c,
    length: Math.round(buildRoute(c.route, c.mode).length),
    mean: mean(full.map((r) => r.meanError)),
    max: Math.max(...full.map((r) => r.maxError)),
    final: mean(full.map((r) => r.finalError)),
    baseMean: mean(base.map((r) => r.meanError)),
    baseMax: Math.max(...base.map((r) => r.maxError)),
  });
}

if (asJson) {
  console.log(JSON.stringify(rows, null, 2));
} else {
  console.log(
    `Похибка позиції, м (середнє за ${seedCount} зернами; «макс.» — найгірша секунда з усіх зерен)\n`,
  );
  console.log(
    '| Сценарій | Довжина, м | Сер. | Макс. | У фіналі | Без корекції: сер. | Без корекції: макс. |',
  );
  console.log('|---|---:|---:|---:|---:|---:|---:|');
  for (const r of rows) {
    console.log(
      `| ${r.label} | ${r.length} | ${fmt(r.mean)} | ${fmt(r.max)} | ${fmt(r.final)} | ${fmt(r.baseMean)} | ${fmt(r.baseMax)} |`,
    );
  }
}
