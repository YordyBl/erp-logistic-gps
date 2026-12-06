import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Versions of the general tariff (entrega 2, fase 2; RN-TAR-01 and RN-TAR-05).
 *
 * Only DRAFT or PUBLISHED is stored: whether a published version is scheduled,
 * current or archived follows from `effective_from`, so no job has to flip it.
 * `prices` holds one row per zone with its five prices in céntimos, and
 * `surcharges` the fixed surcharges (RN-TAR-04); both are read and written
 * whole, never queried by field. One draft per organization.
 */
export class TariffVersions1795000000000 implements MigrationInterface {
  name = 'TariffVersions1795000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "tariff_versions" ("id" uuid NOT NULL, "organization_id" uuid NOT NULL, "number" integer NOT NULL, "status" character varying(10) NOT NULL, "effective_from" date, "prices" jsonb NOT NULL, "surcharges" jsonb NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, "published_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "pk_tariff_versions" PRIMARY KEY ("id"), CONSTRAINT "uq_tariff_versions_organization_number" UNIQUE ("organization_id", "number"), CONSTRAINT "chk_tariff_versions_status" CHECK ("status" IN ('DRAFT', 'PUBLISHED')), CONSTRAINT "chk_tariff_versions_publication" CHECK (("status" = 'DRAFT') = ("effective_from" IS NULL AND "published_at" IS NULL)), CONSTRAINT "chk_tariff_versions_number" CHECK ("number" > 0), CONSTRAINT "chk_tariff_versions_prices" CHECK (jsonb_typeof("prices") = 'array'), CONSTRAINT "chk_tariff_versions_surcharges" CHECK (jsonb_typeof("surcharges") = 'object'), CONSTRAINT "fk_tariff_versions_organization" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE NO ACTION)`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_tariff_versions_one_draft" ON "tariff_versions" ("organization_id") WHERE "status" = 'DRAFT'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "tariff_versions"`);
  }
}
