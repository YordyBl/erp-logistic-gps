import type { GeometryRejection } from './ZoneGeometry.js';

/** The file the admin picked: KML is converted to GeoJSON in the browser before it is sent. */
export type ZoneImportFormat = 'GEOJSON' | 'KML';

/** What happened to one feature of the file. */
export type ZoneImportOutcome = 'CREATED' | 'REPLACED' | 'OMITTED';

/** Why a feature was not imported: not a usable polygon, or the admin chose to leave it out. */
export type ZoneImportOmission = GeometryRejection | 'LEFT_OUT';

export interface ZoneImportLine {
  readonly name: string;
  /** Geometry type as written in the file, or null when it had none. */
  readonly sourceType: string | null;
  readonly outcome: ZoneImportOutcome;
  /** Set only for omitted features. */
  readonly reason: ZoneImportOmission | null;
}

/** One confirmed import, kept so the zones screen can show the last one (lienzo «Última importación»). */
export interface ZoneImport {
  readonly id: string;
  readonly organizationId: string;
  readonly fileName: string;
  readonly format: ZoneImportFormat;
  readonly importedAt: string;
  readonly lines: readonly ZoneImportLine[];
}
