/**
 * 高解像度の都道府県境界を、LED向けサイズに軽量簡略化して出力する。
 * 入力: tmp-geo 内の高精細 GeoJSON
 * 出力: data/japan-prefectures.geojson （properties: id, name）
 */
import { readFileSync, writeFileSync, existsSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const NAMES = {
  "01": "北海道", "02": "青森県", "03": "岩手県", "04": "宮城県", "05": "秋田県",
  "06": "山形県", "07": "福島県", "08": "茨城県", "09": "栃木県", "10": "群馬県",
  "11": "埼玉県", "12": "千葉県", "13": "東京都", "14": "神奈川県", "15": "新潟県",
  "16": "富山県", "17": "石川県", "18": "福井県", "19": "山梨県", "20": "長野県",
  "21": "岐阜県", "22": "静岡県", "23": "愛知県", "24": "三重県", "25": "滋賀県",
  "26": "京都府", "27": "大阪府", "28": "兵庫県", "29": "奈良県", "30": "和歌山県",
  "31": "鳥取県", "32": "島根県", "33": "岡山県", "34": "広島県", "35": "山口県",
  "36": "徳島県", "37": "香川県", "38": "愛媛県", "39": "高知県", "40": "福岡県",
  "41": "佐賀県", "42": "長崎県", "43": "熊本県", "44": "大分県", "45": "宮崎県",
  "46": "鹿児島県", "47": "沖縄県"
};

function pad2(v) {
  return String(v ?? "").replace(/\D/g, "").padStart(2, "0").slice(-2);
}

function prefIdFromProps(props = {}) {
  const raw = props.id ?? props.code ?? props.pref ?? props.PREF ?? props.ken
    ?? props.N03_001 ?? props.pref_code ?? props.ISO ?? props.iso;
  if (raw != null && String(raw).trim()) {
    const s = String(raw);
    if (/^\d{1,2}$/.test(s)) return pad2(s);
    const m = s.match(/(?:JP-?)?(\d{2})/i);
    if (m) return m[1];
  }
  const name = props.name || props.P || props.NAM || props.NAME_JP || props.pref_name || props.N03_001;
  if (name) {
    const hit = Object.entries(NAMES).find(([, n]) => n === name || name.startsWith(n.replace(/[都道府県]$/, "")));
    if (hit) return hit[0];
  }
  return "";
}

function dist2(a, b, c) {
  const x = b[0];
  const y = b[1];
  const x1 = a[0];
  const y1 = a[1];
  const x2 = c[0];
  const y2 = c[1];
  const dx = x2 - x1;
  const dy = y2 - y1;
  if (dx === 0 && dy === 0) return Math.hypot(x - x1, y - y1);
  const t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy));
}

function simplifyRing(ring, tolerance) {
  if (!Array.isArray(ring) || ring.length < 5) return ring;
  const keep = new Uint8Array(ring.length);
  keep[0] = 1;
  keep[ring.length - 1] = 1;
  const stack = [[0, ring.length - 1]];
  while (stack.length) {
    const [start, end] = stack.pop();
    let maxD = 0;
    let idx = -1;
    for (let i = start + 1; i < end; i += 1) {
      const d = dist2(ring[start], ring[i], ring[end]);
      if (d > maxD) {
        maxD = d;
        idx = i;
      }
    }
    if (idx >= 0 && maxD > tolerance) {
      keep[idx] = 1;
      if (idx - start > 1) stack.push([start, idx]);
      if (end - idx > 1) stack.push([idx, end]);
    }
  }
  const out = [];
  for (let i = 0; i < ring.length; i += 1) if (keep[i]) out.push(ring[i]);
  if (out.length >= 4) {
    const a = out[0];
    const b = out[out.length - 1];
    if (a[0] !== b[0] || a[1] !== b[1]) out.push([a[0], a[1]]);
  }
  return out.length >= 4 ? out : ring;
}

function ringArea(ring) {
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i += 1) {
    sum += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
  }
  return Math.abs(sum) / 2;
}

function simplifyPolygon(poly, tolerance, minArea) {
  if (!poly?.length) return null;
  const outer = simplifyRing(poly[0], tolerance);
  if (outer.length < 4 || ringArea(outer) < minArea) return null;
  const holes = poly.slice(1)
    .map((ring) => simplifyRing(ring, tolerance))
    .filter((ring) => ring.length >= 4 && ringArea(ring) >= minArea * 0.25);
  return [outer, ...holes];
}

function simplifyCoords(coords, type, tolerance, minArea) {
  if (type === "Polygon") {
    const poly = simplifyPolygon(coords, tolerance, minArea);
    return poly ? [poly] : [];
  }
  if (type === "MultiPolygon") {
    return coords
      .map((poly) => simplifyPolygon(poly, tolerance, minArea))
      .filter(Boolean);
  }
  return coords;
}

function countPoints(geom) {
  let n = 0;
  const walk = (c) => {
    if (!Array.isArray(c)) return;
    if (typeof c[0] === "number") {
      n += 1;
      return;
    }
    c.forEach(walk);
  };
  walk(geom.coordinates);
  return n;
}

function quantize(ring, digits = 5) {
  const f = 10 ** digits;
  return ring.map(([x, y]) => [Math.round(x * f) / f, Math.round(y * f) / f]);
}

function quantizeGeom(geom, digits = 5) {
  if (geom.type === "Polygon") {
    return { type: "Polygon", coordinates: geom.coordinates.map((r) => quantize(r, digits)) };
  }
  return {
    type: "MultiPolygon",
    coordinates: geom.coordinates.map((poly) => poly.map((r) => quantize(r, digits)))
  };
}

const srcPath = process.argv[2]
  ? resolve(process.argv[2])
  : resolve(ROOT, "tmp-geo/prefectures-hires.geojson");
if (!existsSync(srcPath)) {
  console.error("missing source", srcPath);
  process.exit(1);
}

const src = JSON.parse(readFileSync(srcPath, "utf8"));
const byId = new Map();
for (const feature of src.features || []) {
  const id = prefIdFromProps(feature.properties || {});
  if (!id || !NAMES[id]) continue;
  const geom = feature.geometry;
  if (!geom || (geom.type !== "Polygon" && geom.type !== "MultiPolygon")) continue;
  if (!byId.has(id)) {
    byId.set(id, {
      type: "Feature",
      properties: { id, name: NAMES[id] },
      geometry: geom.type === "Polygon"
        ? { type: "MultiPolygon", coordinates: [geom.coordinates] }
        : { type: "MultiPolygon", coordinates: [...geom.coordinates] }
    });
  } else {
    const cur = byId.get(id);
    if (geom.type === "Polygon") cur.geometry.coordinates.push(geom.coordinates);
    else cur.geometry.coordinates.push(...geom.coordinates);
  }
}

const TOLERANCE = Number(process.argv[3] || 0.00035);
// deg^2 の下限。小さな岩礁は落とす（見た目の県境は維持）
const MIN_AREA = Number(process.argv[4] || 0.00002);
const features = [...byId.keys()].sort().map((id) => {
  const f = byId.get(id);
  f.geometry.coordinates = simplifyCoords(f.geometry.coordinates, "MultiPolygon", TOLERANCE, MIN_AREA);
  if (!f.geometry.coordinates.length) {
    throw new Error(`empty geometry for ${id}`);
  }
  f.geometry = quantizeGeom(f.geometry, 5);
  return f;
});

const out = { type: "FeatureCollection", features };
const outPath = resolve(ROOT, "data/japan-prefectures.geojson");
writeFileSync(outPath, JSON.stringify(out));
let pts = 0;
for (const f of features) pts += countPoints(f.geometry);
console.log(JSON.stringify({
  features: features.length,
  points: pts,
  bytes: Buffer.byteLength(JSON.stringify(out)),
  tolerance: TOLERANCE,
  outPath
}, null, 2));
