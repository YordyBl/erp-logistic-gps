import type { CoverageZone, CoverageZoneStatus } from '../domain/CoverageZone.js';
import type { ZoneGeometry } from '../domain/ZoneGeometry.js';
import type { ZoneImport, ZoneImportFormat, ZoneImportLine } from '../domain/ZoneImport.js';
import type { ZoneOverlap } from './ports.js';

/** Serializable zone returned by every coverage-zone route. */
export interface CoverageZoneDto {
  readonly id: string;
  readonly name: string;
  readonly color: string;
  readonly priority: number;
  readonly status: CoverageZoneStatus;
  readonly geometry: ZoneGeometry | null;
  readonly pendingGeometry: ZoneGeometry | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** A saved zone plus the overlaps found while saving it (RN-ZON-06 asks to warn). */
export interface SavedCoverageZoneDto {
  readonly zone: CoverageZoneDto;
  readonly overlaps: readonly ZoneOverlap[];
}

export function toCoverageZoneDto(zone: CoverageZone): CoverageZoneDto {
  return {
    id: zone.id,
    name: zone.name,
    color: zone.color,
    priority: zone.priority,
    status: zone.status,
    geometry: zone.geometry,
    pendingGeometry: zone.pendingGeometry,
    createdAt: zone.createdAt,
    updatedAt: zone.updatedAt,
  };
}

/** An import with the counts the zones screen shows («7 polígonos leídos · 6 creados · 1 omitido»). */
export interface ZoneImportDto {
  readonly id: string;
  readonly fileName: string;
  readonly format: ZoneImportFormat;
  readonly importedAt: string;
  readonly polygonsRead: number;
  readonly created: number;
  readonly replaced: number;
  readonly omitted: number;
  readonly lines: readonly ZoneImportLine[];
}

export function toZoneImportDto(record: ZoneImport): ZoneImportDto {
  const count = (outcome: ZoneImportLine['outcome']) => record.lines.filter((line) => line.outcome === outcome).length;
  return {
    id: record.id,
    fileName: record.fileName,
    format: record.format,
    importedAt: record.importedAt,
    polygonsRead: record.lines.filter((line) => line.sourceType === 'Polygon' || line.sourceType === 'MultiPolygon').length,
    created: count('CREATED'),
    replaced: count('REPLACED'),
    omitted: count('OMITTED'),
    lines: record.lines,
  };
}
