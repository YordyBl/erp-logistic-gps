import { CoverageZoneValidationError } from './errors.js';
import { checkZoneGeometry, type GeometryCheck } from './ZoneGeometry.js';

/** RN-ZON-02: at most 200 polygons per file. The 5 MB cap is the HTTP body limit. */
export const MAX_POLYGONS_PER_FILE = 200;

/** One feature of an uploaded GeoJSON file, already checked. */
export interface ZoneFileFeature {
  /** 1-based position in the file, used to name unnamed polygons. */
  readonly index: number;
  /** Geometry type as written in the file (`LineString`, `Point`...), or null. */
  readonly sourceType: string | null;
  /** `properties.name` as written, trimmed; null when absent or blank. */
  readonly sourceName: string | null;
  /** The zone name to use: `properties.name` or «Zona N» (RN-ZON-03). */
  readonly name: string;
  /** Set by the review step: replace the shape of the zone that has this name (RN-ZON-04). */
  readonly replaceExisting: boolean;
  readonly check: GeometryCheck;
}

/**
 * Reads a GeoJSON `FeatureCollection` or single `Feature` (RN-ZON-02).
 *
 * Points and lines are not rejected as a whole file: they come back with a
 * `NOT_A_POLYGON` check so the review can list them as skipped (RN-ZON-03).
 * Only an unreadable file, a non-GeoJSON document or one over the polygon cap
 * fails outright.
 */
export function readZoneFile(text: string): ZoneFileFeature[] {
  let document: unknown;
  try {
    document = JSON.parse(text);
  } catch {
    throw fileError('The file is not valid JSON', 'NOT_JSON');
  }

  const features = toFeatures(document);
  const read = features.map((feature, position) => readFeature(feature, position + 1));
  const polygons = read.filter((feature) => feature.sourceType === 'Polygon' || feature.sourceType === 'MultiPolygon');

  if (polygons.length === 0) {
    throw fileError('The file has no Polygon or MultiPolygon features', 'NO_POLYGONS');
  }
  if (polygons.length > MAX_POLYGONS_PER_FILE) {
    throw fileError(`The file has more than ${MAX_POLYGONS_PER_FILE} polygons`, 'TOO_MANY_POLYGONS');
  }

  return read;
}

function toFeatures(document: unknown): unknown[] {
  if (isRecord(document) && document.type === 'FeatureCollection' && Array.isArray(document.features)) {
    return document.features;
  }
  if (isRecord(document) && document.type === 'Feature') {
    return [document];
  }
  throw fileError('Upload a GeoJSON FeatureCollection or Feature', 'NOT_GEOJSON');
}

function readFeature(feature: unknown, index: number): ZoneFileFeature {
  const geometry = isRecord(feature) ? feature.geometry : undefined;
  const properties = isRecord(feature) && isRecord(feature.properties) ? feature.properties : {};
  const sourceType = isRecord(geometry) && typeof geometry.type === 'string' ? geometry.type : null;
  const rawName = typeof properties.name === 'string' ? properties.name.trim().replace(/\s+/g, ' ') : '';
  const sourceName = rawName.length > 0 ? rawName.slice(0, 60) : null;

  return {
    index,
    sourceType,
    sourceName,
    name: sourceName !== null && sourceName.length >= 2 ? sourceName : `Zona ${index}`,
    replaceExisting: properties.replaceExisting === true,
    check: checkZoneGeometry(geometry),
  };
}

function fileError(message: string, reason: string): CoverageZoneValidationError {
  return new CoverageZoneValidationError(message, { field: 'file', reason });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
