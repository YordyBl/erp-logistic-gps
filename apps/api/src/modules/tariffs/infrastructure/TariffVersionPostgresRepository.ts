import type { DataSource } from 'typeorm';

import type { TariffVersionRepository } from '../application/ports.js';
import { TariffInvariantError } from '../domain/errors.js';
import { TariffVersion, type Surcharges, type TariffVersionStatus, type ZonePrices } from '../domain/TariffVersion.js';

interface VersionRow {
  readonly id: string;
  readonly organization_id: string;
  readonly number: number;
  readonly status: TariffVersionStatus;
  readonly effective_from: string | null;
  readonly prices: ZonePrices[];
  readonly surcharges: Surcharges;
  readonly created_at: Date;
  readonly updated_at: Date;
  readonly published_at: Date | null;
}

// `date` goes out as text: the driver would otherwise build a Date at local midnight.
const SELECT_VERSION = `SELECT "id", "organization_id", "number", "status", "effective_from"::text AS "effective_from",
  "prices", "surcharges", "created_at", "updated_at", "published_at"
  FROM "tariff_versions"`;

const UPSERT_VERSION = `INSERT INTO "tariff_versions" ("id", "organization_id", "number", "status", "effective_from",
  "prices", "surcharges", "created_at", "updated_at", "published_at")
  VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, $9, $10)
  ON CONFLICT ("id") DO UPDATE SET "status" = EXCLUDED."status", "effective_from" = EXCLUDED."effective_from",
    "prices" = EXCLUDED."prices", "surcharges" = EXCLUDED."surcharges",
    "updated_at" = EXCLUDED."updated_at", "published_at" = EXCLUDED."published_at"
  WHERE "tariff_versions"."organization_id" = EXCLUDED."organization_id" AND "tariff_versions"."status" = 'DRAFT'`;

/**
 * PostgreSQL adapter for {@link TariffVersionRepository}.
 *
 * Every query carries the organization; the upsert only touches a draft of
 * the same tenant, so a published version is never rewritten.
 */
export class TariffVersionPostgresRepository implements TariffVersionRepository {
  constructor(private readonly dataSource: DataSource) {}

  async list(organizationId: string): Promise<TariffVersion[]> {
    const rows: VersionRow[] = await this.dataSource.query(
      `${SELECT_VERSION} WHERE "organization_id" = $1 ORDER BY "number"`,
      [organizationId],
    );
    return rows.map(toVersion);
  }

  async findById(organizationId: string, versionId: string): Promise<TariffVersion | null> {
    const rows: VersionRow[] = await this.dataSource.query(
      `${SELECT_VERSION} WHERE "organization_id" = $1 AND "id" = $2`,
      [organizationId, versionId],
    );
    return rows[0] === undefined ? null : toVersion(rows[0]);
  }

  async findDraft(organizationId: string): Promise<TariffVersion | null> {
    const rows: VersionRow[] = await this.dataSource.query(
      `${SELECT_VERSION} WHERE "organization_id" = $1 AND "status" = 'DRAFT'`,
      [organizationId],
    );
    return rows[0] === undefined ? null : toVersion(rows[0]);
  }

  async save(version: TariffVersion): Promise<void> {
    try {
      await this.dataSource.query(UPSERT_VERSION, [
        version.id,
        version.organizationId,
        version.number,
        version.status,
        version.effectiveFrom,
        JSON.stringify(version.prices),
        JSON.stringify(version.surcharges),
        version.createdAt,
        version.updatedAt,
        version.publishedAt,
      ]);
    } catch (error) {
      const constraint = readConstraint(error);
      if (constraint === 'uq_tariff_versions_one_draft' || constraint === 'uq_tariff_versions_organization_number') {
        // Two admins started a draft at the same time: the second one loses.
        throw new TariffInvariantError('There is already a draft; edit or discard it', { field: 'status' });
      }
      throw error;
    }
  }

  async deleteDraft(organizationId: string, versionId: string): Promise<void> {
    await this.dataSource.query(
      `DELETE FROM "tariff_versions" WHERE "organization_id" = $1 AND "id" = $2 AND "status" = 'DRAFT'`,
      [organizationId, versionId],
    );
  }
}

function toVersion(row: VersionRow): TariffVersion {
  return TariffVersion.restore({
    id: row.id,
    organizationId: row.organization_id,
    number: row.number,
    status: row.status,
    effectiveFrom: row.effective_from,
    prices: row.prices,
    surcharges: row.surcharges,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    publishedAt: row.published_at?.toISOString() ?? null,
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
