import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Coverage zones (entrega 2, fase 1) and the PostGIS extension (ADR-002 §5).
 *
 * A zone is a courier-defined polygon set with a name, a colour and a priority.
 * `geometry` is the published shape that orders are matched against;
 * `pending_geometry` holds an edit that is not published yet (RN-ZON-07). A
 * draft zone was never published, so it only has a pending shape, while an
 * active or paused zone always has a published one.
 *
 * PostGIS is installed in `public` so that schema-scoped integration tests keep
 * resolving `geometry` through `search_path`. Reverting drops the table but
 * keeps the extension: it is database-wide, and dropping it would break any
 * other schema or later feature that uses it.
 */
export class CoverageZones1794800000000 implements MigrationInterface {
  name = 'CoverageZones1794800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS postgis WITH SCHEMA public`);
    await queryRunner.query(
      `CREATE TABLE "coverage_zones" ("id" uuid NOT NULL, "organization_id" uuid NOT NULL, "name" character varying(60) NOT NULL, "color" character varying(7) NOT NULL, "priority" integer NOT NULL, "status" character varying(10) NOT NULL, "geometry" geometry(MultiPolygon, 4326), "pending_geometry" geometry(MultiPolygon, 4326), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, CONSTRAINT "pk_coverage_zones" PRIMARY KEY ("id"), CONSTRAINT "chk_coverage_zones_status" CHECK ("status" IN ('DRAFT', 'ACTIVE', 'PAUSED')), CONSTRAINT "chk_coverage_zones_color" CHECK ("color" ~ '^#[0-9a-f]{6}$'), CONSTRAINT "chk_coverage_zones_priority" CHECK ("priority" BETWEEN 1 AND 999), CONSTRAINT "chk_coverage_zones_shape" CHECK (CASE WHEN "status" = 'DRAFT' THEN "geometry" IS NULL AND "pending_geometry" IS NOT NULL ELSE "geometry" IS NOT NULL END), CONSTRAINT "chk_coverage_zones_updated_at" CHECK ("updated_at" >= "created_at"), CONSTRAINT "fk_coverage_zones_organization" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE NO ACTION)`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_coverage_zones_organization_name" ON "coverage_zones" ("organization_id", lower("name"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "idx_coverage_zones_geometry" ON "coverage_zones" USING GIST ("geometry")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "coverage_zones"`);
  }
}
