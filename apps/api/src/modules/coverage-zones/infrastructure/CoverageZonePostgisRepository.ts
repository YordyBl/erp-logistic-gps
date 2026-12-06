import type { DataSource, EntityManager } from 'typeorm';

import type {
  CoverageZoneRepository,
  ShapeInspection,
  ShapeToInspect,
  ZoneOverlap,
  ZoneShapeInspector,
} from '../application/ports.js';
import { CoverageZone, type CoverageZoneStatus } from '../domain/CoverageZone.js';
import { coverageZoneNameInUse } from '../domain/errors.js';
import type { Position, ZoneGeometry } from '../domain/ZoneGeometry.js';
import type { ZoneImport, ZoneImportFormat, ZoneImportLine } from '../domain/ZoneImport.js';

interface ZoneRow {
  readonly id: string;
  readonly organization_id: string;
  readonly name: string;
  readonly color: string;
  readonly priority: number;
  readonly status: CoverageZoneStatus;
  readonly geometry: ZoneGeometry | null;
  readonly pending_geometry: ZoneGeometry | null;
  readonly created_at: Date;
  readonly updated_at: Date;
}

const SELECT_ZONE = `SELECT "id", "organization_id", "name", "color", "priority", "status",
  ST_AsGeoJSON("geometry")::json AS "geometry", ST_AsGeoJSON("pending_geometry")::json AS "pending_geometry",
  "created_at", "updated_at"
  FROM "coverage_zones"`;

const UPSERT_ZONE = `INSERT INTO "coverage_zones" ("id", "organization_id", "name", "color", "priority", "status",
  "geometry", "pending_geometry", "created_at", "updated_at")
  VALUES ($1, $2, $3, $4, $5, $6, ST_SetSRID(ST_GeomFromGeoJSON($7::text), 4326),
    ST_SetSRID(ST_GeomFromGeoJSON($8::text), 4326), $9, $10)
  ON CONFLICT ("id") DO UPDATE SET "name" = EXCLUDED."name", "color" = EXCLUDED."color",
    "priority" = EXCLUDED."priority", "status" = EXCLUDED."status", "geometry" = EXCLUDED."geometry",
    "pending_geometry" = EXCLUDED."pending_geometry", "updated_at" = EXCLUDED."updated_at"
  WHERE "coverage_zones"."organization_id" = EXCLUDED."organization_id"`;

/**
 * PostgreSQL + PostGIS adapter for {@link CoverageZoneRepository}.
 *
 * Shapes travel as GeoJSON text (`ST_GeomFromGeoJSON` / `ST_AsGeoJSON`), so
 * no TypeORM geometry mapping is involved. Every query carries the
 * organization, and the upsert refuses to overwrite another tenant's row.
 */
export class CoverageZonePostgisRepository implements CoverageZoneRepository {
  constructor(private readonly dataSource: DataSource) {}

  async list(organizationId: string): Promise<CoverageZone[]> {
    const rows: ZoneRow[] = await this.dataSource.query(
      `${SELECT_ZONE} WHERE "organization_id" = $1 ORDER BY "priority", lower("name"), "id"`,
      [organizationId],
    );
    return rows.map(toZone);
  }

  async findById(organizationId: string, zoneId: string): Promise<CoverageZone | null> {
    const rows: ZoneRow[] = await this.dataSource.query(
      `${SELECT_ZONE} WHERE "organization_id" = $1 AND "id" = $2`,
      [organizationId, zoneId],
    );
    return rows[0] === undefined ? null : toZone(rows[0]);
  }

  async findByName(organizationId: string, name: string): Promise<CoverageZone | null> {
    const rows: ZoneRow[] = await this.dataSource.query(
      `${SELECT_ZONE} WHERE "organization_id" = $1 AND lower("name") = lower($2)`,
      [organizationId, name],
    );
    return rows[0] === undefined ? null : toZone(rows[0]);
  }

  async save(zone: CoverageZone): Promise<void> {
    await this.saveAll([zone]);
  }

  async saveAll(zones: readonly CoverageZone[]): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      for (const zone of zones) {
        await upsert(manager, zone);
      }
    });
  }

  async saveImport(zones: readonly CoverageZone[], record: ZoneImport): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      for (const zone of zones) {
        await upsert(manager, zone);
      }
      await manager.query(
        `INSERT INTO "coverage_zone_imports" ("id", "organization_id", "file_name", "format", "lines", "imported_at")
         VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
        [record.id, record.organizationId, record.fileName, record.format, JSON.stringify(record.lines), record.importedAt],
      );
    });
  }

  async latestImport(organizationId: string): Promise<ZoneImport | null> {
    const rows: Array<{
      id: string; organization_id: string; file_name: string; format: ZoneImportFormat; lines: ZoneImportLine[]; imported_at: Date;
    }> = await this.dataSource.query(
      `SELECT "id", "organization_id", "file_name", "format", "lines", "imported_at"
         FROM "coverage_zone_imports" WHERE "organization_id" = $1
        ORDER BY "imported_at" DESC, "id" DESC LIMIT 1`,
      [organizationId],
    );
    const row = rows[0];
    return row === undefined ? null : {
      id: row.id,
      organizationId: row.organization_id,
      fileName: row.file_name,
      format: row.format,
      importedAt: row.imported_at.toISOString(),
      lines: row.lines,
    };
  }

  async locate(organizationId: string, [longitude, latitude]: Position): Promise<CoverageZone | null> {
    const rows: ZoneRow[] = await this.dataSource.query(
      `${SELECT_ZONE}
       WHERE "organization_id" = $1 AND "status" = 'ACTIVE'
         AND ST_Covers("geometry", ST_SetSRID(ST_MakePoint($2, $3), 4326))
       ORDER BY "priority", "created_at", "id"
       LIMIT 1`,
      [organizationId, longitude, latitude],
    );
    return rows[0] === undefined ? null : toZone(rows[0]);
  }
}

/**
 * PostGIS answers validity (`ST_IsValid`), area on the spheroid and overlaps,
 * in one query for the whole batch. Overlaps are computed only between valid
 * shapes, because `ST_Intersection` fails on invalid ones; edges that merely
 * touch are not overlaps.
 */
export class PostgisZoneShapeInspector implements ZoneShapeInspector {
  constructor(private readonly dataSource: DataSource) {}

  async inspect(
    organizationId: string,
    shapes: readonly ShapeToInspect[],
    ignoreZoneIds: readonly string[],
  ): Promise<ShapeInspection[]> {
    if (shapes.length === 0) {
      return [];
    }

    const rows: Array<{ valid: boolean; area_km2: number; overlaps: ZoneOverlap[] }> = await this.dataSource.query(
      `WITH "shapes" AS (
         SELECT ("ordinality" - 1)::int AS "position", "item"->>'name' AS "name",
                ST_SetSRID(ST_GeomFromGeoJSON("item"->>'geometry'), 4326) AS "geom"
           FROM jsonb_array_elements($2::jsonb) WITH ORDINALITY AS "items"("item", "ordinality")
       ), "checked" AS (
         SELECT "position", "name", "geom", ST_IsValid("geom") AS "valid" FROM "shapes"
       ), "existing" AS (
         SELECT "id", "name", COALESCE("pending_geometry", "geometry") AS "geom"
           FROM "coverage_zones"
          WHERE "organization_id" = $1 AND NOT ("id" = ANY($3::uuid[]))
       )
       SELECT "c"."valid",
              CASE WHEN "c"."valid" THEN round((ST_Area("c"."geom"::geography) / 1e6)::numeric, 2)::float8 ELSE 0 END AS "area_km2",
              COALESCE((
                SELECT json_agg("o" ORDER BY "o"."name")
                  FROM (
                    SELECT "e"."id"::text AS "zoneId", "e"."name",
                           round((ST_Area(ST_Intersection("c"."geom", "e"."geom")::geography) / 1e6)::numeric, 2)::float8 AS "areaKm2"
                      FROM "existing" "e"
                     WHERE CASE WHEN "c"."valid"
                                THEN ST_Intersects("c"."geom", "e"."geom") AND NOT ST_Touches("c"."geom", "e"."geom")
                                ELSE false END
                    UNION ALL
                    SELECT NULL, "b"."name",
                           round((ST_Area(ST_Intersection("c"."geom", "b"."geom")::geography) / 1e6)::numeric, 2)::float8
                      FROM "checked" "b"
                     WHERE CASE WHEN "c"."valid" AND "b"."valid" AND "b"."position" <> "c"."position"
                                THEN ST_Intersects("c"."geom", "b"."geom") AND NOT ST_Touches("c"."geom", "b"."geom")
                                ELSE false END
                  ) "o"
              ), '[]'::json) AS "overlaps"
         FROM "checked" "c"
        ORDER BY "c"."position"`,
      [
        organizationId,
        JSON.stringify(shapes.map((shape) => ({ name: shape.name, geometry: JSON.stringify(shape.geometry) }))),
        [...ignoreZoneIds],
      ],
    );

    return rows.map((row) => ({ valid: row.valid, areaKm2: row.area_km2, overlaps: row.overlaps }));
  }
}

async function upsert(manager: EntityManager, zone: CoverageZone): Promise<void> {
  try {
    await manager.query(UPSERT_ZONE, [
      zone.id,
      zone.organizationId,
      zone.name,
      zone.color,
      zone.priority,
      zone.status,
      zone.geometry === null ? null : JSON.stringify(zone.geometry),
      zone.pendingGeometry === null ? null : JSON.stringify(zone.pendingGeometry),
      zone.createdAt,
      zone.updatedAt,
    ]);
  } catch (error) {
    if (readConstraint(error) === 'uq_coverage_zones_organization_name') {
      throw coverageZoneNameInUse(zone.name);
    }
    throw error;
  }
}

function toZone(row: ZoneRow): CoverageZone {
  return CoverageZone.restore({
    id: row.id,
    organizationId: row.organization_id,
    name: row.name,
    color: row.color,
    priority: row.priority,
    status: row.status,
    geometry: row.geometry,
    pendingGeometry: row.pending_geometry,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  });
}

/** The unique index name is the stable contract; `pg` puts it on the wrapped driver error. */
function readConstraint(error: unknown): string | undefined {
  const driverError = typeof error === 'object' && error !== null ? (error as { driverError?: unknown }).driverError : undefined;
  const constraint = typeof driverError === 'object' && driverError !== null
    ? (driverError as { constraint?: unknown }).constraint
    : undefined;
  return typeof constraint === 'string' ? constraint : undefined;
}
