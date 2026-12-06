import type { QueryRunner } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';

import { CoverageZones1794800000000 } from '../../migrations/1794800000000-CoverageZones.js';

async function run(direction: 'up' | 'down'): Promise<string[]> {
  const query = vi.fn().mockResolvedValue(undefined);
  await new CoverageZones1794800000000()[direction]({ query } as unknown as QueryRunner);
  return query.mock.calls.map(([sql]) => String(sql));
}

describe('CoverageZones1794800000000', () => {
  it('enables PostGIS in public before creating the zones table and its indexes', async () => {
    const statements = await run('up');

    expect(statements[0]).toBe('CREATE EXTENSION IF NOT EXISTS postgis WITH SCHEMA public');
    expect(statements[1]).toContain('CREATE TABLE "coverage_zones"');
    expect(statements[1]).toContain('"geometry" geometry(MultiPolygon, 4326)');
    expect(statements[1]).toContain('"pending_geometry" geometry(MultiPolygon, 4326)');
    expect(statements[1]).toContain(
      `CHECK (CASE WHEN "status" = 'DRAFT' THEN "geometry" IS NULL AND "pending_geometry" IS NOT NULL ELSE "geometry" IS NOT NULL END)`,
    );
    expect(statements.slice(2)).toEqual([
      'CREATE UNIQUE INDEX "uq_coverage_zones_organization_name" ON "coverage_zones" ("organization_id", lower("name"))',
      'CREATE INDEX "idx_coverage_zones_geometry" ON "coverage_zones" USING GIST ("geometry")',
    ]);
  });

  it('drops only the table on revert and keeps the database-wide extension', async () => {
    expect(await run('down')).toEqual(['DROP TABLE "coverage_zones"']);
  });
});
