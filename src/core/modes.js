/**
 * Способи пересування та їхні параметри.
 *  - speedBase: множник швидкості, при якому повзунок «×1,00» дає типову швидкість режиму;
 *  - routeKind: для якого профілю будуємо маршрут і швидкість (мото їде як авто);
 *  - lateralAccel: допустиме бічне прискорення на віражі, м/с².
 */
export const TRAVEL_MODES = Object.freeze({
  walk: Object.freeze({
    label: 'Пішки',
    speedBase: 1,
    routeKind: 'walk',
    lateralAccel: undefined,
  }),
  bike: Object.freeze({
    label: 'Вело',
    speedBase: 1.3,
    routeKind: 'bike',
    lateralAccel: 1.6,
  }),
  moto: Object.freeze({
    label: 'Мото',
    speedBase: 1.1,
    routeKind: 'car',
    lateralAccel: 3.4,
  }),
  car: Object.freeze({
    label: 'Авто',
    speedBase: 2,
    routeKind: 'car',
    lateralAccel: 2.2,
  }),
});

export const MODE_IDS = Object.freeze(Object.keys(TRAVEL_MODES));

/** Профіль маршрутизації для способу пересування */
export const routeKind = (mode) => (TRAVEL_MODES[mode] || TRAVEL_MODES.car).routeKind;
export const speedBase = (mode) => (TRAVEL_MODES[mode] || { speedBase: 1 }).speedBase;
export const lateralAccel = (mode) => (TRAVEL_MODES[mode] || {}).lateralAccel;
