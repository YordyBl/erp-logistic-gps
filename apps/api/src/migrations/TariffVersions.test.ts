import type { QueryRunner } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';

import { TariffVersions1795000000000 } from '../../migrations/1795000000000-TariffVersions.js';

async function run(direction: 'up' | 'down'): Promise<string[]> {
  const query = vi.fn().mockResolvedValue(undefined);
  await new TariffVersions1795000000000()[direction]({ query } as unknown as QueryRunner);
  return query.mock.calls.map(([sql]) => String(sql));
}

describe('TariffVersions1795000000000', () => {
  it('creates numbered versions per organization, published only with a start date, and one draft at most', async () => {
    const statements = await run('up');

    expect(statements[0]).toContain('CREATE TABLE "tariff_versions"');
    expect(statements[0]).toContain('UNIQUE ("organization_id", "number")');
    expect(statements[0]).toContain(`CHECK ("status" IN ('DRAFT', 'PUBLISHED'))`);
    expect(statements[0]).toContain(`CHECK (("status" = 'DRAFT') = ("effective_from" IS NULL AND "published_at" IS NULL))`);
    expect(statements[0]).toContain(`CHECK (jsonb_typeof("prices") = 'array')`);
    expect(statements[0]).toContain(`CHECK (jsonb_typeof("surcharges") = 'object')`);
    expect(statements[0]).toContain('REFERENCES "organizations"("id") ON DELETE RESTRICT');
    expect(statements[1]).toBe(
      `CREATE UNIQUE INDEX "uq_tariff_versions_one_draft" ON "tariff_versions" ("organization_id") WHERE "status" = 'DRAFT'`,
    );
  });

  it('drops the table on revert', async () => {
    expect(await run('down')).toEqual(['DROP TABLE "tariff_versions"']);
  });
});
