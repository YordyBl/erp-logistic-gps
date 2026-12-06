import { CoverageZoneValidationError } from './errors.js';

/** Longitude, latitude in WGS84 (EPSG:4326), the GeoJSON order. */
export type Position = readonly [number, number];

/**
 * The only shape a zone stores. A GeoJSON `Polygon` is accepted on input and
 * wrapped, so the database column and every reader deal with one type.
 */
export interface ZoneGeometry {
  readonly type: 'MultiPolygon';
  readonly coordinates: readonly (readonly (readonly Position[])[])[];
}

/**
 * Why a shape cannot become a zone (RN-ZON-03). The web shows each code in
 * Spanish; `SELF_INTERSECTION` comes from PostGIS, the rest from this file.
 */
export type GeometryRejection =
  | 'NOT_A_POLYGON'
  | 'INVALID_COORDINATES'
  | 'COORDINATES_OUT_OF_RANGE'
  | 'RING_NOT_CLOSED'
  | 'TOO_FEW_VERTICES'
  | 'TOO_MANY_VERTICES'
  | 'SELF_INTERSECTION';

export type GeometryCheck =
  | { readonly ok: true; readonly geometry: ZoneGeometry }
  | { readonly ok: false; readonly reason: GeometryRejection };

/** Bounds a single zone so one upload cannot turn into a huge row. */
export const MAX_VERTICES_PER_ZONE = 20_000;

/**
 * Structural check of a GeoJSON geometry, without the database.
 *
 * Rings must be closed (first position equals the last) and keep at least three
 * distinct vertices. A third coordinate (altitude, common in files converted
 * from KML) is dropped. Self-intersections need real geometry maths, so PostGIS
 * decides those afterwards (`ST_IsValid`).
 */
export function checkZoneGeometry(value: unknown): GeometryCheck {
  if (!isRecord(value) || (value.type !== 'Polygon' && value.type !== 'MultiPolygon')) {
    return { ok: false, reason: 'NOT_A_POLYGON' };
  }

  const polygons = value.type === 'Polygon' ? [value.coordinates] : value.coordinates;
  if (!Array.isArray(polygons) || polygons.length === 0) {
    return { ok: false, reason: 'INVALID_COORDINATES' };
  }

  let vertices = 0;
  const normalized: Position[][][] = [];

  for (const polygon of polygons) {
    if (!Array.isArray(polygon) || polygon.length === 0) {
      return { ok: false, reason: 'INVALID_COORDINATES' };
    }

    const rings: Position[][] = [];
    for (const ring of polygon) {
      const checked = checkRing(ring);
      if (!checked.ok) {
        return checked;
      }
      vertices += checked.ring.length;
      rings.push(checked.ring);
    }
    normalized.push(rings);
  }

  if (vertices > MAX_VERTICES_PER_ZONE) {
    return { ok: false, reason: 'TOO_MANY_VERTICES' };
  }

  return { ok: true, geometry: { type: 'MultiPolygon', coordinates: normalized } };
}

/** Throwing form for drawn shapes, where any rejection is a bad request. */
export function parseZoneGeometry(value: unknown): ZoneGeometry {
  const checked = checkZoneGeometry(value);
  if (!checked.ok) {
    throw new CoverageZoneValidationError(`geometry is not a valid zone shape: ${checked.reason}`, {
      field: 'geometry',
      reason: checked.reason,
    });
  }
  return checked.geometry;
}

type RingCheck =
  | { readonly ok: true; readonly ring: Position[] }
  | { readonly ok: false; readonly reason: GeometryRejection };

function checkRing(ring: unknown): RingCheck {
  if (!Array.isArray(ring)) {
    return { ok: false, reason: 'INVALID_COORDINATES' };
  }

  const positions: Position[] = [];
  for (const position of ring) {
    if (
      !Array.isArray(position) ||
      position.length < 2 ||
      position.length > 3 ||
      !position.every((coordinate) => typeof coordinate === 'number' && Number.isFinite(coordinate))
    ) {
      return { ok: false, reason: 'INVALID_COORDINATES' };
    }
    const longitude = position[0] as number;
    const latitude = position[1] as number;
    if (longitude < -180 || longitude > 180 || latitude < -90 || latitude > 90) {
      return { ok: false, reason: 'COORDINATES_OUT_OF_RANGE' };
    }
    positions.push([longitude, latitude]);
  }

  const first = positions[0];
  const last = positions[positions.length - 1];
  if (first === undefined || last === undefined || first[0] !== last[0] || first[1] !== last[1]) {
    return { ok: false, reason: 'RING_NOT_CLOSED' };
  }

  const distinct = new Set(positions.map(([longitude, latitude]) => `${longitude},${latitude}`));
  if (distinct.size < 3) {
    return { ok: false, reason: 'TOO_FEW_VERTICES' };
  }

  return { ok: true, ring: positions };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
