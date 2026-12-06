import type { QueryRunner } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';

import { CoverageZoneImports1794900000000 } from '../../migrations/1794900000000-CoverageZoneImports.js';

async function run(direction: 'up' | 'down'): Promise<string[]> {
  const query = vi.fn().mockResolvedValue(undefined);
  await new CoverageZoneImports1794900000000()[direction]({ query } as unknown as QueryRunner);
  return query.mock.calls.map(([sql]) => String(sql));
}

describe('CoverageZoneImports1794900000000', () => {
  it('creates the import records per organization with their lines as a JSON array', async () => {
    const statements = await run('up');

    expect(statements[0]).toContain('CREATE TABLE "coverage_zone_imports"');
    expect(statements[0]).toContain(`CHECK ("format" IN ('GEOJSON', 'KML'))`);
    expect(statements[0]).toContain(`CHECK (jsonb_typeof("lines") = 'array')`);
    expect(statements[0]).toContain('REFERENCES "organizations"("id") ON DELETE RESTRICT');
    expect(statements[1]).toBe(
      'CREATE INDEX "idx_coverage_zone_imports_organization_imported_at" ON "coverage_zone_imports" ("organization_id", "imported_at" DESC)',
    );
  });

  it('drops the table on revert', async () => {
    expect(await run('down')).toEqual(['DROP TABLE "coverage_zone_imports"']);
  });
});
