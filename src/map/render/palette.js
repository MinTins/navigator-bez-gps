/**
 * Стилі векторної карти (схема OpenMapTiles): палітри, ширини доріг, розміри підписів.
 * Лише дані — жодної логіки малювання.
 */

export const MAX_TILE_ZOOM = 14;

/** Атрибути об'єктів, які декодер MVT залишає (решта відкидається для економії пам'яті). */
export const KEPT_PROPS = new Set([
  'class',
  'subclass',
  'brunnel',
  'ramp',
  'name',
  'rank',
  'housenumber',
  'oneway',
]);

export const FONT = 'Onest, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

export const PALETTES = {
  light: {
    land: '#edefe9',
    residential: '#e8eae4',
    commercial: '#ece7e1',
    industrial: '#e6e4e9',
    cemetery: '#d3e4cf',
    hospital: '#f2e3e1',
    school: '#eee9d8',
    grass: '#d9ead0',
    wood: '#c9dfbd',
    park: '#d6e8cb',
    sand: '#f1ebd0',
    rock: '#dcd9d3',
    farmland: '#edeedd',
    pitch: '#cfe5c6',
    water: '#aed2e8',
    waterLine: '#9ac4de',
    building: '#dcd8d0',
    buildingEdge: '#c9c4ba',
    aeroway: '#dcdce2',
    casing: {
      motorway: '#c98c55',
      trunk: '#d29c5f',
      primary: '#cdb26a',
      secondary: '#c2b88c',
      tertiary: '#c2c8cd',
      minor: '#cbd0d4',
      service: '#d3d7da',
      def: '#c8cdd1',
    },
    fill: {
      motorway: '#f7b77c',
      trunk: '#f9c98c',
      primary: '#fbe19a',
      secondary: '#fff3c4',
      tertiary: '#ffffff',
      minor: '#ffffff',
      service: '#ffffff',
      def: '#ffffff',
    },
    path: '#a89786',
    rail: '#8b959c',
    label: '#2e3c45',
    halo: 'rgba(255,255,255,0.88)',
    placeLabel: '#1f2d36',
    waterLabel: '#4a7da4',
    house: '#6c7b85',
  },
  dark: {
    land: '#142029',
    residential: '#16232c',
    commercial: '#18262f',
    industrial: '#172530',
    cemetery: '#183029',
    hospital: '#251f26',
    school: '#242321',
    grass: '#18301f',
    wood: '#16301f',
    park: '#1a3324',
    sand: '#2a2b27',
    rock: '#222b31',
    farmland: '#17262a',
    pitch: '#1b3a28',
    water: '#0c2535',
    waterLine: '#123349',
    building: '#1d2d38',
    buildingEdge: '#2a3e4c',
    aeroway: '#1e2b34',
    casing: {
      motorway: '#0b1319',
      trunk: '#0b1319',
      primary: '#0b1319',
      secondary: '#0b1319',
      tertiary: '#0b1319',
      minor: '#0b1319',
      service: '#0b1319',
      def: '#0b1319',
    },
    fill: {
      motorway: '#71879a',
      trunk: '#667d8f',
      primary: '#5b717f',
      secondary: '#50646f',
      tertiary: '#445662',
      minor: '#394b56',
      service: '#304049',
      def: '#304049',
    },
    path: '#5d7281',
    rail: '#566976',
    label: '#b9c8d2',
    halo: 'rgba(10,20,27,0.88)',
    placeLabel: '#dbe6ec',
    waterLabel: '#6fa2c8',
    house: '#8196a4',
  },
};

/** Клас дороги → [ширина на z16 у CSS-пікселях, мінімальний масштаб показу]. */
export const ROAD_STYLES = {
  motorway: [10, 5],
  trunk: [9, 5],
  primary: [8, 7],
  secondary: [7, 8],
  tertiary: [6, 9],
  minor: [4.6, 12],
  service: [3, 14.5],
  track: [2, 14],
  path: [1.5, 14],
  bridge: [3, 13],
  pier: [2, 14],
  rail: [1.4, 11],
  transit: [1.4, 13],
  ferry: [1.2, 8],
  busway: [3, 14],
  raceway: [3, 14],
};

/** Порядок малювання від нижнього до верхнього шару. */
export const ROAD_ORDER = [
  'track',
  'path',
  'service',
  'minor',
  'tertiary',
  'secondary',
  'primary',
  'trunk',
  'motorway',
];

/** Клас населеного пункту → [мін. масштаб, розмір шрифту, вага]. */
export const PLACE_STYLES = {
  country: [0, 15, 700],
  state: [4, 13, 600],
  city: [4, 18, 700],
  town: [8, 15, 600],
  village: [11, 13, 500],
  hamlet: [12, 12, 500],
  suburb: [11, 12.5, 600],
  quarter: [13, 12, 500],
  neighbourhood: [14, 11.5, 500],
  isolated_dwelling: [15, 11, 500],
};

/** Клас землекористування → ключ кольору. */
export const LANDUSE_COLORS = {
  residential: 'residential',
  suburb: 'residential',
  neighbourhood: 'residential',
  quarter: 'residential',
  commercial: 'commercial',
  retail: 'commercial',
  industrial: 'industrial',
  cemetery: 'cemetery',
  hospital: 'hospital',
  school: 'school',
  university: 'school',
  college: 'school',
  kindergarten: 'school',
  playground: 'pitch',
  pitch: 'pitch',
  stadium: 'pitch',
  garden: 'park',
};

/** Клас земного покриву → ключ кольору. */
export const LANDCOVER_COLORS = {
  grass: 'grass',
  wood: 'wood',
  sand: 'sand',
  rock: 'rock',
  farmland: 'farmland',
  wetland: 'grass',
  ice: 'rock',
};
