import { describe, it, expect } from 'vitest';
import golden from './fixtures/golden-engine.json';
import { demoRoute } from './helpers.js';
import { createScenario, stepScenario, SIM_DT } from '../src/simulation/ScenarioRunner.js';

/**
 * Регресійний («золотий») тест рефакторингу: траєкторії, записані з монолітного прототипу
 * (один клас DeadReckoner на ~600 рядків), мають збігатися з траєкторіями модульного рушія число в число.
 * Пішохідні сценарії досі ті самі, що записані з прототипу; транспортні перезаписано після переробки детектора зупинок.
 * Генератор випадкових чисел детермінований (mulberry32), тож будь-яка зміна порядку викликів або формул помітна.
 */
describe('рушій відтворює еталонні траєкторії прототипу', () => {
  for (const [id, g] of Object.entries(golden)) {
    it(
      id,
      () => {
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
        expect(sim.t).toBe(g.simT);
        expect(dr.stepCount).toBe(g.steps);
        expect(dr.cloud.resampleCount).toBe(g.resamples);
        expect(traj.length).toBe(g.traj.length);
        for (let i = 0; i < traj.length; i++) {
          expect(traj[i][0], `sEst @${(i + 1) * 10}s`).toBe(g.traj[i][0]);
          expect(traj[i][1], `sStd @${(i + 1) * 10}s`).toBe(g.traj[i][1]);
          expect(traj[i][2], `truth @${(i + 1) * 10}s`).toBe(g.traj[i][2]);
        }
      },
      60000,
    );
  }
});
