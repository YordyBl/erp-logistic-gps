import type { CoverageZone } from '../domain/CoverageZone.js';
import type { ZoneImport } from '../domain/ZoneImport.js';
import type { Position, ZoneGeometry } from '../domain/ZoneGeometry.js';

export type { Clock } from '../../../shared/clock.js';

export interface IdGenerator {
  nextId(): string;
}

/** Persistence port. Every read is tenant-scoped: the organization is part of the key. */
export interface CoverageZoneRepository {
  /** Zones of one organization, by priority (1 first), then name. */
  list(organizationId: string): Promise<CoverageZone[]>;

  findById(organizationId: string, zoneId: string): Promise<CoverageZone | null>;

  /** Case-insensitive, like the unique index. */
  findByName(organizationId: string, name: string): Promise<CoverageZone | null>;

  save(zone: CoverageZone): Promise<void>;

  /** Saves several zones atomically: an import creates all of them or none. */
  saveAll(zones: readonly CoverageZone[]): Promise<void>;

  /** Saves the zones of an import and its record in one transaction: all of it or nothing. */
  saveImport(zones: readonly CoverageZone[], record: ZoneImport): Promise<void>;

  /** The organization's most recent import, or null when it never imported a file. */
  latestImport(organizationId: string): Promise<ZoneImport | null>;

  /**
   * The active zone that covers a point (RN-ZON-05). When zones overlap, the
   * lowest priority number wins (RN-ZON-06); ties go to the oldest zone.
   */
  locate(organizationId: string, position: Position): Promise<CoverageZone | null>;
}

/** A shape to inspect, named so overlaps between shapes of one batch can be reported. */
export interface ShapeToInspect {
  readonly name: string;
  readonly geometry: ZoneGeometry;
}

export interface ZoneOverlap {
  /** The overlapped zone, or null when it is another shape of the same batch. */
  readonly zoneId: string | null;
  readonly name: string;
  readonly areaKm2: number;
}

export interface ShapeInspection {
  /** False when PostGIS finds the shape invalid, such as a self-intersection. */
  readonly valid: boolean;
  readonly areaKm2: number;
  /** Overlaps with the organization's zones and with the other shapes of the batch. */
  readonly overlaps: readonly ZoneOverlap[];
}

/**
 * Geometry questions only the database answers well (validity, area, overlap).
 * Results come back in the order of `shapes`.
 */
export interface ZoneShapeInspector {
  inspect(
    organizationId: string,
    shapes: readonly ShapeToInspect[],
    /** Zones whose current shape is being replaced, left out of the overlap check. */
    ignoreZoneIds: readonly string[],
  ): Promise<ShapeInspection[]>;
}
