import demos from '../src/data/demoRoutes.json';
import { Route } from '../src/route/Route.js';
import { routeKind, lateralAccel } from '../src/core/modes.js';

/** Будує маршрут із вбудованих демо-даних для вказаного режиму */
export function demoRoute(key, mode) {
  const d = demos[key];
  const route = new Route(d.coords, {
    steps: d.steps,
    stepsMode: d.mode,
    title: d.title,
  });
  route.setProfile(routeKind(mode), lateralAccel(mode));
  return route;
}
