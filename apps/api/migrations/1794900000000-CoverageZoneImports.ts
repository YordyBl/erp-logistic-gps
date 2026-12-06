import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Record of each confirmed coverage-zone import (lienzo Zonas, «Última importación»).
 *
 * `lines` keeps what happened to every feature of the file (created, replaced or
 * omitted with its reason) as JSON: it is read back whole for the summary and
 * its detail, never queried by field. The row is written in the same
 * transaction as the zones it created.
 */
export class CoverageZoneImports1794900000000 implements MigrationInterface {
  name = 'CoverageZoneImports1794900000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "coverage_zone_imports" ("id" uuid NOT NULL, "organization_id" uuid NOT NULL, "file_name" character varying(255) NOT NULL, "format" character varying(10) NOT NULL, "lines" jsonb NOT NULL, "imported_at" TIMESTAMP WITH TIME ZONE NOT NULL, CONSTRAINT "pk_coverage_zone_imports" PRIMARY KEY ("id"), CONSTRAINT "chk_coverage_zone_imports_format" CHECK ("format" IN ('GEOJSON', 'KML')), CONSTRAINT "chk_coverage_zone_imports_lines" CHECK (jsonb_typeof("lines") = 'array'), CONSTRAINT "fk_coverage_zone_imports_organization" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE NO ACTION)`,
    );
    await queryRunner.query(
      `CREATE INDEX "idx_coverage_zone_imports_organization_imported_at" ON "coverage_zone_imports" ("organization_id", "imported_at" DESC)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "coverage_zone_imports"`);
  }
}
