import { randomUUID } from 'node:crypto';

import { Client } from 'pg';
import type { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDataSource } from '../../../infrastructure/database/data-source.js';
import { CoverageZone } from '../domain/CoverageZone.js';
import { CoverageZoneInvariantError } from '../domain/errors.js';
import { parseZoneGeometry } from '../domain/ZoneGeometry.js';
import { CoverageZonePostgisRepository, PostgisZoneShapeInspector } from './CoverageZonePostgisRepository.js';

const NOW = '2026-12-05T10:00:00.000Z';

/**
 * Skips without `DATABASE_URL`. A reachable database without the migrated
 * `coverage_zones` table is a defect (same policy as the other modules), so
 * that case throws instead of skipping.
 */
async function probe(): Promise<string | null> {
  const url = process.env.DATABASE_URL?.trim();
  if (url === undefined || url.length === 0) {
    process.stderr.write('[coverage-zones:integration] Skipping PostGIS tests: DATABASE_URL is not set.\n');
    return null;
  }
  const client = new Client({ connectionString: url, connectionTimeoutMillis: 2000 });
  try {
    await client.connect();
    const result = await client.query<{ table: string | null }>(`SELECT to_regclass('public.coverage_zones')::text AS "table"`);
    if (result.rows[0]?.table == null) {
      throw new Error('coverage_zones is missing: run the migrations (npm run migration:run -w apps/api)');
    }
    return url;
  } finally {
    await client.end();
  }
}

const databaseUrl = await probe();

/** Rounded vertices: `-77.05 + 0.01` is -77.03999999999999, which would make neighbouring squares overlap. */
function square(x: number, y: number, size = 0.01) {
  const round = (value: number) => Number(value.toFixed(6));
  const [x2, y2] = [round(x + size), round(y + size)];
  return parseZoneGeometry({
    type: 'Polygon',
    coordinates: [[[x, y], [x2, y], [x2, y2], [x, y2], [x, y]]],
  });
}

describe.skipIf(databaseUrl === null)('coverage zones persistence (PostgreSQL + PostGIS)', () => {
  let dataSource: DataSource;
  let repository: CoverageZonePostgisRepository;
  let inspector: PostgisZoneShapeInspector;
  const organizations: string[] = [];

  beforeAll(async () => {
    dataSource = createDataSource({ url: databaseUrl as string });
    await dataSource.initialize();
    repository = new CoverageZonePostgisRepository(dataSource);
    inspector = new PostgisZoneShapeInspector(dataSource);
  });

  afterAll(async () => {
    for (const organizationId of organizations) {
      await dataSource.query('DELETE FROM coverage_zone_imports WHERE organization_id = $1', [organizationId]);
      await dataSource.query('DELETE FROM coverage_zones WHERE organization_id = $1', [organizationId]);
      await dataSource.query('DELETE FROM organizations WHERE id = $1', [organizationId]);
    }
    await dataSource.destroy();
  });

  async function newOrganization(): Promise<string> {
    const organizationId = randomUUID();
    await dataSource.query(`INSERT INTO organizations (id, name, created_at) VALUES ($1, $2, now())`, [
      organizationId,
      'Coverage Zones Integration Test',
    ]);
    organizations.push(organizationId);
    return organizationId;
  }

  function zone(organizationId: string, name: string, priority: number, shape: ReturnType<typeof square>) {
    return CoverageZone.draft({ id: randomUUID(), organizationId, name, color: '#0c7a4b', priority, shape, createdAt: NOW });
  }

  it('round-trips a zone with its published and pending shapes', async () => {
    const organizationId = await newOrganization();
    const published = zone(organizationId, 'Moderna', 1, square(-77.05, -12.12)).publish(NOW);
    const edited = published.withShape(square(-77.06, -12.13), NOW);
    await repository.save(edited);

    const read = await repository.findById(organizationId, edited.id);
    expect(read?.geometry).toEqual(published.geometry);
    expect(read?.pendingGeometry).toEqual(edited.pendingGeometry);
    expect((await repository.findByName(organizationId, 'MODERNA'))?.id).toBe(edited.id);
    expect(await repository.findById(await newOrganization(), edited.id)).toBeNull();
  });

  it('locates a point in the active zone with the lowest priority number (RN-ZON-05, RN-ZON-06)', async () => {
    const organizationId = await newOrganization();
    const moderna = zone(organizationId, 'Moderna', 1, square(-77.05, -12.12)).publish(NOW);
    const centro = zone(organizationId, 'Centro', 2, square(-77.045, -12.115)).publish(NOW);
    const paused = zone(organizationId, 'Pausada', 3, square(-76.9, -12.0)).publish(NOW).pause(NOW);
    const draft = zone(organizationId, 'Borrador', 4, square(-76.8, -12.0));
    await repository.saveAll([centro, moderna, paused, draft]);

    expect((await repository.locate(organizationId, [-77.042, -12.112]))?.name).toBe('Moderna');
    expect((await repository.locate(organizationId, [-77.037, -12.107]))?.name).toBe('Centro');
    expect(await repository.locate(organizationId, [-76.895, -11.995])).toBeNull();
    expect(await repository.locate(organizationId, [-76.795, -11.995])).toBeNull();
    expect(await repository.locate(organizationId, [-70, -15])).toBeNull();
  });

  it('rejects a repeated name in any letter case and saves an import all or nothing', async () => {
    const organizationId = await newOrganization();
    await repository.save(zone(organizationId, 'Moderna', 1, square(-77.05, -12.12)));

    await expect(
      repository.saveAll([zone(organizationId, 'Sur', 2, square(-77, -12.2)), zone(organizationId, 'moderna', 3, square(-76.9, -12.2))]),
    ).rejects.toThrow(CoverageZoneInvariantError);
    expect((await repository.list(organizationId)).map((saved) => saved.name)).toEqual(['Moderna']);
  });

  it('saves an import with its record and reads back the latest one; a failed import leaves neither', async () => {
    const organizationId = await newOrganization();
    const record = (id: string, fileName: string, importedAt: string) => ({
      id, organizationId, fileName, format: 'KML' as const, importedAt,
      lines: [
        { name: 'Sur', sourceType: 'Polygon', outcome: 'CREATED' as const, reason: null },
        { name: 'Ate', sourceType: 'LineString', outcome: 'OMITTED' as const, reason: 'NOT_A_POLYGON' as const },
      ],
    });
    expect(await repository.latestImport(organizationId)).toBeNull();

    await repository.saveImport([zone(organizationId, 'Sur', 1, square(-77, -12.2))], record(randomUUID(), 'antes.kml', NOW));
    const latest = record(randomUUID(), 'zonas-courier.kml', '2026-12-06T10:00:00.000Z');
    await repository.saveImport([zone(organizationId, 'Norte', 2, square(-77, -11.9))], latest);
    expect(await repository.latestImport(organizationId)).toEqual(latest);

    await expect(repository.saveImport(
      [zone(organizationId, 'sur', 3, square(-76.9, -12.2))],
      record(randomUUID(), 'fallida.kml', '2026-12-07T10:00:00.000Z'),
    )).rejects.toThrow(CoverageZoneInvariantError);
    expect((await repository.latestImport(organizationId))?.fileName).toBe('zonas-courier.kml');
    expect(await repository.latestImport(await newOrganization())).toBeNull();
  });

  it('reports invalid shapes, areas and real overlaps, not edges that only touch', async () => {
    const organizationId = await newOrganization();
    const moderna = zone(organizationId, 'Moderna', 1, square(-77.05, -12.12));
    await repository.save(moderna);
    const bowtie = parseZoneGeometry({
      type: 'Polygon',
      coordinates: [[[-77, -12], [-76.99, -11.99], [-76.99, -12], [-77, -11.99], [-77, -12]]],
    });

    const [centro, touching, invalid, ignored] = await inspector.inspect(
      organizationId,
      [
        { name: 'Centro', geometry: square(-77.045, -12.115) },
        { name: 'Vecina', geometry: square(-77.04, -12.12) },
        { name: 'Moño', geometry: bowtie },
        { name: 'Reemplazo', geometry: square(-77.05, -12.12) },
      ],
      [moderna.id],
    );

    expect(centro?.valid).toBe(true);
    expect(centro?.areaKm2).toBeGreaterThan(1);
    expect(centro?.overlaps.map((overlap) => overlap.name)).toEqual(['Reemplazo', 'Vecina']);
    expect(touching?.overlaps.map((overlap) => overlap.name)).toEqual(['Centro']);
    expect(invalid).toEqual({ valid: false, areaKm2: 0, overlaps: [] });
    // Moderna is being replaced, so only shapes of the batch overlap the replacement.
    expect(ignored?.overlaps.every((overlap) => overlap.zoneId === null)).toBe(true);
  });
});
