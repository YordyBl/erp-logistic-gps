import { randomUUID } from 'node:crypto';

import { Client } from 'pg';
import type { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDataSource } from '../../../infrastructure/database/data-source.js';
import { TariffInvariantError } from '../domain/errors.js';
import { TariffVersion } from '../domain/TariffVersion.js';
import { TariffVersionPostgresRepository } from './TariffVersionPostgresRepository.js';

const NOW = '2026-12-06T15:00:00.000Z';

/**
 * Skips without `DATABASE_URL`. A reachable database without the migrated
 * `tariff_versions` table is a defect (same policy as the other modules).
 */
async function probe(): Promise<string | null> {
  const url = process.env.DATABASE_URL?.trim();
  if (url === undefined || url.length === 0) {
    process.stderr.write('[tariffs:integration] Skipping PostgreSQL tests: DATABASE_URL is not set.\n');
    return null;
  }
  const client = new Client({ connectionString: url, connectionTimeoutMillis: 2000 });
  try {
    await client.connect();
    const result = await client.query<{ table: string | null }>(`SELECT to_regclass('public.tariff_versions')::text AS "table"`);
    if (result.rows[0]?.table == null) {
      throw new Error('tariff_versions is missing: run the migrations (npm run migration:run -w apps/api)');
    }
    return url;
  } finally {
    await client.end();
  }
}

const databaseUrl = await probe();

describe.skipIf(databaseUrl === null)('tariff versions persistence (PostgreSQL)', () => {
  let dataSource: DataSource;
  let repository: TariffVersionPostgresRepository;
  const organizations: string[] = [];

  beforeAll(async () => {
    dataSource = createDataSource({ url: databaseUrl as string });
    await dataSource.initialize();
    repository = new TariffVersionPostgresRepository(dataSource);
  });

  afterAll(async () => {
    for (const organizationId of organizations) {
      await dataSource.query('DELETE FROM tariff_versions WHERE organization_id = $1', [organizationId]);
      await dataSource.query('DELETE FROM organizations WHERE id = $1', [organizationId]);
    }
    await dataSource.destroy();
  });

  async function newOrganization(): Promise<string> {
    const organizationId = randomUUID();
    await dataSource.query(`INSERT INTO organizations (id, name, created_at) VALUES ($1, $2, now())`, [
      organizationId,
      'Tariffs Integration Test',
    ]);
    organizations.push(organizationId);
    return organizationId;
  }

  function draft(organizationId: string, number: number) {
    const zoneId = randomUUID();
    return TariffVersion.draft({
      id: randomUUID(),
      organizationId,
      number,
      createdAt: NOW,
      prices: [{ zoneId, upTo1KgCents: 800, upTo3KgCents: 900, upTo5KgCents: 1100, upTo10KgCents: 1300, extraKgCents: 100 }],
      surcharges: { codPercentBp: 250, codMinimumCents: 100, retryPercentBp: 5000, returnPercentBp: 10000, outOfWindowCents: 400, fragileCents: 200, sameDayCents: 500 },
    });
  }

  it('round-trips a published version with its date and prices, tenant-scoped', async () => {
    const organizationId = await newOrganization();
    const published = draft(organizationId, 1).publish({
      effectiveFrom: '2026-12-31',
      today: '2026-12-06',
      latestEffectiveFrom: null,
      activeZoneIds: [],
      now: NOW,
    });
    await repository.save(published);

    expect(await repository.findById(organizationId, published.id)).toEqual(published);
    expect(await repository.findById(await newOrganization(), published.id)).toBeNull();
    expect(await repository.findDraft(organizationId)).toBeNull();
  });

  it('keeps one draft per organization and deletes only drafts', async () => {
    const organizationId = await newOrganization();
    const first = draft(organizationId, 1);
    await repository.save(first);
    await expect(repository.save(draft(organizationId, 2))).rejects.toThrow(TariffInvariantError);

    await repository.deleteDraft(organizationId, first.id);
    expect(await repository.list(organizationId)).toEqual([]);
  });
});
