/**
 * Малювання векторного тайла (схема OpenMapTiles) у canvas.
 *
 * Порядок шарів: землекористування → вода → аеродроми → будівлі → дороги → підписи.
 * Геометрією займається TileScene, розміщенням підписів — LabelPlacer, а тут лише послідовність шарів.
 */
import { TileScene } from './TileScene.js';
import { LabelPlacer } from './LabelPlacer.js';
import {
  PALETTES,
  ROAD_STYLES,
  ROAD_ORDER,
  PLACE_STYLES,
  LANDUSE_COLORS,
  LANDCOVER_COLORS,
} from './palette.js';

const CASED_CLASSES = ROAD_ORDER.filter((c) => c !== 'path' && c !== 'track');
const RAIL_CLASSES = ['rail', 'transit', 'ferry'];
const NON_AREA_WATER = new Set(['river', 'ocean', 'sea', 'bay', 'strait']);

export class VectorTileRenderer {
  /** @param {{createCanvas?: (size:number)=>HTMLCanvasElement}} [options] */
  constructor({ createCanvas } = {}) {
    this.createCanvas =
      createCanvas ||
      ((size) => {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = size;
        return canvas;
      });
  }

  /**
   * @param {object} layers декодовані шари тайла даних
   * @param {number} z @param {number} x @param {number} y тайл, що малюється (може бути глибшим за z14)
   * @param {{dark?:boolean, k?:number, zp?:number, xp?:number, yp?:number}} [opts]
   * @returns {HTMLCanvasElement} canvas 256·k × 256·k
   */
  render(layers, z, x, y, opts = {}) {
    const scene = new TileScene(layers, z, x, y, opts);
    const palette = opts.dark ? PALETTES.dark : PALETTES.light;
    const canvas = this.createCanvas(scene.size);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = palette.land;
    ctx.fillRect(0, 0, scene.size, scene.size);

    this.#drawLanduse(ctx, scene, palette);
    this.#drawWater(ctx, scene, palette);
    this.#drawAeroways(ctx, scene, palette);
    this.#drawBuildings(ctx, scene, palette);
    this.#drawRoads(ctx, scene, palette);

    const labels = new LabelPlacer(ctx, palette, scene.k);
    this.#drawStreetNames(scene, palette, labels);
    this.#drawHouseNumbers(scene, palette, labels);
    this.#drawWaterNames(scene, palette, labels);
    this.#drawPlaces(scene, palette, labels);
    return canvas;
  }

  /* ---- площі: landuse, landcover, park ---- */
  #drawLanduse(ctx, scene, P) {
    const landuse = scene.group('landuse', (p) => LANDUSE_COLORS[p.class], [3]);
    for (const [cls, list] of Object.entries(landuse)) {
      ctx.fillStyle = P[P[cls] ? cls : 'residential'];
      ctx.fill(scene.polygonPath(list));
    }
    const landcover = scene.group('landcover', (p) => LANDCOVER_COLORS[p.class], [3]);
    for (const [cls, list] of Object.entries(landcover)) {
      ctx.fillStyle = P[LANDCOVER_COLORS[cls]];
      ctx.fill(scene.polygonPath(list));
    }
    const parks = scene.group('park', () => 'park', [3]).park;
    if (parks) {
      ctx.globalAlpha = 0.55;
      ctx.fillStyle = P.park;
      ctx.fill(scene.polygonPath(parks));
      ctx.globalAlpha = 1;
    }
  }

  /* ---- вода ---- */
  #drawWater(ctx, scene, P) {
    const { z, k, zw } = scene;
    const waters = scene.group('water', () => 'w', [3]).w;
    if (waters) {
      ctx.fillStyle = P.water;
      ctx.fill(scene.polygonPath(waters));
    }
    const lines = scene.group(
      'waterway',
      (p) => {
        if (p.class === 'river' || p.class === 'canal') return 'big';
        if (p.class === 'stream' || p.class === 'drain' || p.class === 'ditch') return 'small';
        return '';
      },
      [2],
    );
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = P.waterLine;
    if (lines.big) {
      ctx.lineWidth = Math.max(1, 5 * zw) * k;
      ctx.stroke(scene.linePath(lines.big));
    }
    if (lines.small && z >= 14) {
      ctx.lineWidth = Math.max(0.8, 1.6 * zw) * k;
      ctx.stroke(scene.linePath(lines.small));
    }
  }

  /* ---- аеродроми ---- */
  #drawAeroways(ctx, scene, P) {
    const { k, zw } = scene;
    const aeroway = scene.group('aeroway', (p) => p.class, [2, 3]);
    if (aeroway.apron) {
      ctx.fillStyle = P.aeroway;
      ctx.fill(scene.polygonPath(aeroway.apron));
    }
    for (const cls of ['runway', 'taxiway']) {
      if (!aeroway[cls]) continue;
      ctx.strokeStyle = P.aeroway;
      ctx.lineWidth = (cls === 'runway' ? 14 : 5) * zw * k;
      ctx.stroke(scene.linePath(aeroway[cls].filter((q) => q.type === 2)));
    }
  }

  /* ---- будівлі ---- */
  #drawBuildings(ctx, scene, P) {
    if (scene.z < 14) return;
    const buildings = scene.group('building', () => 'b', [3]).b;
    if (!buildings) return;
    const path = scene.polygonPath(buildings);
    ctx.fillStyle = P.building;
    ctx.fill(path);
    if (scene.z >= 16) {
      ctx.strokeStyle = P.buildingEdge;
      ctx.lineWidth = 0.8 * scene.k;
      ctx.stroke(path);
    }
  }

  /* ---- дороги ---- */
  #drawRoads(ctx, scene, P) {
    const { z, k, zw } = scene;
    const roads = scene.group(
      'transportation',
      (p) => {
        let cls = p.class;
        if (!cls) return '';
        cls = cls.replace(/_construction$/, '');
        const style = ROAD_STYLES[cls];
        if (!style || z < style[1] - 0.01) return '';
        return cls + '|' + (p.brunnel || '');
      },
      [2],
    );
    const byClass = (cls, brunnel) => roads[cls + '|' + brunnel] || [];
    const width = (cls) => Math.max(0.7, ROAD_STYLES[cls][0] * zw) * k;

    const pass = (brunnel, alpha) => {
      ctx.globalAlpha = alpha;
      for (const cls of CASED_CLASSES) {
        const list = byClass(cls, brunnel);
        if (!list.length) continue;
        ctx.strokeStyle = P.casing[cls] || P.casing.def;
        ctx.lineWidth = width(cls) + (z >= 15 ? 2.2 * k : 1.2 * k);
        ctx.stroke(scene.linePath(list));
      }
      for (const cls of CASED_CLASSES) {
        const list = byClass(cls, brunnel);
        if (!list.length) continue;
        ctx.strokeStyle = P.fill[cls] || P.fill.def;
        ctx.lineWidth = width(cls);
        ctx.stroke(scene.linePath(list));
      }
      ctx.globalAlpha = 1;
    };
    pass('tunnel', 0.4);
    pass('', 1);
    pass('bridge', 1);

    // стежки й треки: пунктир
    ctx.strokeStyle = P.path;
    ctx.lineCap = 'butt';
    for (const cls of ['track', 'path']) {
      const list = [].concat(byClass(cls, ''), byClass(cls, 'bridge'));
      if (!list.length) continue;
      const w = width(cls);
      ctx.globalAlpha = z >= 17 ? 0.9 : 0.7;
      ctx.lineWidth = w;
      ctx.setLineDash([w * 2.6, w * 1.9]);
      ctx.stroke(scene.linePath(list));
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
    }
    // залізниця, транзит, пороми
    for (const cls of RAIL_CLASSES) {
      const list = [].concat(byClass(cls, ''), byClass(cls, 'bridge'), byClass(cls, 'tunnel'));
      if (!list.length) continue;
      const w = width(cls);
      ctx.strokeStyle = P.rail;
      ctx.lineWidth = w;
      ctx.setLineDash([w * 4, w * 3]);
      ctx.stroke(scene.linePath(list));
      ctx.setLineDash([]);
    }
    ctx.lineCap = 'round';
  }

  /* ---- назви вулиць уздовж лінії ---- */
  #drawStreetNames(scene, P, labels) {
    const { z, k } = scene;
    const source = scene.layers.transportation_name;
    if (z < 15 || !source) return;
    const seen = {};
    const features = source.features
      .filter((ft) => ft.props.name && scene.visible(ft) && ft.type === 2)
      .sort((a, b) => ROAD_ORDER.indexOf(b.props.class) - ROAD_ORDER.indexOf(a.props.class));
    for (const ft of features) {
      const style = ROAD_STYLES[ft.props.class];
      if (!style || z < style[1] + 0.5) continue;
      const name = ft.props.name;
      const fontSize = z >= 17 ? 12 : 11;
      if ((seen[name] || 0) >= 2) continue;
      const w = labels.measure(name, fontSize, 500) + 8 * k;
      for (const ring of ft.rings) {
        const spot = this.#bestLabelSpot(scene, labels, ring, w);
        if (!spot) continue;
        labels.reserve(spot.rect);
        labels.draw(name, spot.c0[0], spot.c0[1], fontSize, 500, P.label, spot.angle, false, 3);
        seen[name] = (seen[name] || 0) + 1;
        break;
      }
    }
  }

  /**
   * Підбирає місце підпису вздовж лінії: найближчу до центра тайла точку, де підпис
   * повністю вміщується, лінія майже пряма й немає накладань.
   */
  #bestLabelSpot(scene, labels, ring, w) {
    const { k, size } = scene;
    const pts = [];
    for (let i = 0; i < ring.length; i += 2) pts.push([scene.X(ring[i]), scene.Y(ring[i + 1])]);
    let length = 0;
    const cum = [0];
    for (let i = 1; i < pts.length; i++) {
      length += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      cum.push(length);
    }
    if (length < w * 1.05) return null;
    const at = (s0) => {
      let i = 1;
      while (i < cum.length - 1 && cum[i] < s0) i++;
      const t = (s0 - cum[i - 1]) / (cum[i] - cum[i - 1] || 1);
      return [
        pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t,
        pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t,
      ];
    };
    let best = null;
    let bestDist = Infinity;
    const step = Math.max(10 * k, w / 8);
    for (let s0 = w / 2; s0 <= length - w / 2; s0 += step) {
      const c0 = at(s0);
      if (c0[0] < -w || c0[1] < -w || c0[0] > size + w || c0[1] > size + w) continue;
      const a2 = at(s0 - w / 2);
      const b2 = at(s0 + w / 2);
      // довжина дуги вікна дорівнює w за побудовою, тож пряма ділянка має хорду ≈ w
      const chord = Math.hypot(b2[0] - a2[0], b2[1] - a2[1]);
      if (chord / w < 0.965) continue;
      let angle = Math.atan2(b2[1] - a2[1], b2[0] - a2[0]);
      if (angle > Math.PI / 2) angle -= Math.PI;
      if (angle < -Math.PI / 2) angle += Math.PI;
      const hw = (Math.abs(Math.cos(angle)) * w + Math.abs(Math.sin(angle)) * size * 0.05 * k) / 2 + 2;
      const hh = (Math.abs(Math.sin(angle)) * w + Math.abs(Math.cos(angle)) * size * 0.05 * k) / 2 + 2;
      const rect = [c0[0] - hw, c0[1] - hh, c0[0] + hw, c0[1] + hh];
      if (rect[0] < 3 || rect[1] < 3 || rect[2] > size - 3 || rect[3] > size - 3 || labels.hits(rect))
        continue;
      const d = Math.hypot(c0[0] - size / 2, c0[1] - size / 2);
      if (d < bestDist) {
        bestDist = d;
        best = { c0, angle, rect };
      }
    }
    return best;
  }

  /* ---- номери будинків ---- */
  #drawHouseNumbers(scene, P, labels) {
    const { z, k, size } = scene;
    const source = scene.layers.housenumber;
    if (z < 18 || !source) return;
    for (const ft of source.features) {
      if (ft.type !== 1 || !ft.props.housenumber || !scene.visible(ft)) continue;
      const px = scene.X(ft.rings[0][0]);
      const py = scene.Y(ft.rings[0][1]);
      if (px < 0 || py < 0 || px > size || py > size) continue;
      const text = String(ft.props.housenumber);
      const w = labels.measure(text, 10.5, 500) + 4;
      const rect = [px - w / 2, py - 7 * k, px + w / 2, py + 7 * k];
      if (labels.hits(rect)) continue;
      labels.reserve(rect);
      labels.draw(text, px, py, 10.5, 500, P.house, 0, false, 2.4);
    }
  }

  /* ---- назви водойм ---- */
  #drawWaterNames(scene, P, labels) {
    const { z, k, f } = scene;
    const source = scene.layers.water_name;
    if (!source || z < 11) return;
    const waterPolygons = scene.layers.water ? scene.layers.water.features : [];
    for (const ft of source.features) {
      if (ft.type !== 1 || !ft.props.name || !scene.visible(ft)) continue;
      const px = scene.X(ft.rings[0][0]);
      const py = scene.Y(ft.rings[0][1]);
      const w = labels.measure(ft.props.name, 12, 500, true);
      // дрібні водойми підписуємо, лише якщо підпис вміщується в полігон води
      // (так зникають фонтани й ставки на дрібних масштабах)
      if (!NON_AREA_WATER.has(ft.props.class)) {
        const rx = ft.rings[0][0];
        const ry = ft.rings[0][1];
        let best = null;
        for (const wf of waterPolygons) {
          if (wf.type !== 3) continue;
          const bb = wf.bbox;
          if (rx >= bb[0] && rx <= bb[2] && ry >= bb[1] && ry <= bb[3]) {
            const area = (bb[2] - bb[0]) * (bb[3] - bb[1]);
            if (!best || area < best.area) best = { area, w: (bb[2] - bb[0]) * f, h: (bb[3] - bb[1]) * f };
          }
        }
        if (!best || best.w < w * 0.85 || best.h < 14 * k) continue;
      }
      const rect = [px - w / 2, py - 8 * k, px + w / 2, py + 8 * k];
      if (labels.hits(rect)) continue;
      labels.reserve(rect);
      labels.draw(ft.props.name, px, py, 12, 500, P.waterLabel, 0, true, 2.8);
    }
  }

  /* ---- населені пункти й райони ---- */
  #drawPlaces(scene, P, labels) {
    const { z, k } = scene;
    const source = scene.layers.place;
    if (!source) return;
    const list = source.features
      .filter((ft) => ft.type === 1 && ft.props.name && PLACE_STYLES[ft.props.class] && scene.visible(ft))
      .sort((a, b) => (a.props.rank || 99) - (b.props.rank || 99));
    for (const ft of list) {
      const [minZoom, fontSize, weight] = PLACE_STYLES[ft.props.class];
      if (z < minZoom) continue;
      // дрібні райони зникають, коли масштаб стає надто великим
      if ((ft.props.class === 'neighbourhood' || ft.props.class === 'quarter') && z > 17) continue;
      const px = scene.X(ft.rings[0][0]);
      const py = scene.Y(ft.rings[0][1]);
      const name = ft.props.name;
      const w = labels.measure(name, fontSize, weight);
      const rect = [px - w / 2 - 2, py - fontSize * k * 0.6, px + w / 2 + 2, py + fontSize * k * 0.6];
      if (labels.hits(rect)) continue;
      labels.reserve(rect);
      labels.draw(name, px, py, fontSize, weight, P.placeLabel, 0, false, 3.4);
    }
  }
}
