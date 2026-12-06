import { describe, expect, it } from 'vitest';

import type { ShapeInspection, ZoneShapeInspector } from '../application/ports.js';
import {
  buildCoverageZonesModule,
  InMemoryCoverageZoneRepository,
  InMemoryZoneShapeInspector,
} from '../composition/composition-root.js';
import { CoverageZone } from '../domain/CoverageZone.js';
import { CoverageZoneInvariantError, CoverageZoneValidationError } from '../domain/errors.js';
import { readZoneFile } from '../domain/ZoneFile.js';
import { checkZoneGeometry } from '../domain/ZoneGeometry.js';

const ORG = '00000000-0000-4000-8000-000000000001';
const OTHER_ORG = '00000000-0000-4000-8000-000000000002';
const NOW = '2026-12-05T10:00:00.000Z';

/** A square polygon around (x, y) in degrees, closed. */
function square(x: number, y: number, size = 0.01) {
  return {
    type: 'Polygon',
    coordinates: [[[x, y], [x + size, y], [x + size, y + size], [x, y + size], [x, y]]],
  };
}

function feature(name: string | undefined, geometry: unknown, extra: Record<string, unknown> = {}) {
  return { type: 'Feature', properties: { ...(name === undefined ? {} : { name }), ...extra }, geometry };
}

function file(...features: unknown[]): string {
  return JSON.stringify({ type: 'FeatureCollection', features });
}

/** The file as the web sends it after the review: with the `source` that the import record keeps. */
function reviewed(features: unknown[], omitted: unknown[] = [], fileName = 'zonas.kml'): string {
  return JSON.stringify({ type: 'FeatureCollection', features, source: { fileName, format: 'KML', omitted } });
}

function setup(inspector?: (repository: InMemoryCoverageZoneRepository) => ZoneShapeInspector) {
  const repository = new InMemoryCoverageZoneRepository();
  let counter = 0;
  const module = buildCoverageZonesModule({
    repository,
    inspector: inspector?.(repository) ?? new InMemoryZoneShapeInspector(repository),
    idGenerator: { nextId: () => `10000000-0000-4000-8000-${String(++counter).padStart(12, '0')}` },
    clock: { now: () => NOW },
  });
  return { module, repository };
}

describe('Zone geometry (RN-ZON-02, RN-ZON-03)', () => {
  it('wraps a Polygon as a MultiPolygon and drops the altitude of KML conversions', () => {
    const checked = checkZoneGeometry({
      type: 'Polygon',
      coordinates: [[[-77, -12, 0], [-76.9, -12, 0], [-76.9, -11.9, 0], [-77, -12, 0]]],
    });

    expect(checked).toEqual({
      ok: true,
      geometry: { type: 'MultiPolygon', coordinates: [[[[-77, -12], [-76.9, -12], [-76.9, -11.9], [-77, -12]]]] },
    });
  });

  it.each([
    ['a line', { type: 'LineString', coordinates: [[-77, -12], [-76.9, -12]] }, 'NOT_A_POLYGON'],
    ['an open ring', { type: 'Polygon', coordinates: [[[-77, -12], [-76.9, -12], [-76.9, -11.9], [-77, -11.9]]] }, 'RING_NOT_CLOSED'],
    ['two distinct vertices', { type: 'Polygon', coordinates: [[[-77, -12], [-76.9, -12], [-77, -12], [-77, -12]]] }, 'TOO_FEW_VERTICES'],
    ['a latitude out of range', { type: 'Polygon', coordinates: [[[-77, -95], [-76.9, -12], [-76.9, -11.9], [-77, -95]]] }, 'COORDINATES_OUT_OF_RANGE'],
    ['text coordinates', { type: 'Polygon', coordinates: [[['-77', '-12']]] }, 'INVALID_COORDINATES'],
  ])('rejects %s', (_label, geometry, reason) => {
    expect(checkZoneGeometry(geometry)).toEqual({ ok: false, reason });
  });
});

describe('Zone file (RN-ZON-02, RN-ZON-03)', () => {
  it('reads a FeatureCollection, keeps lines as skipped rows and names unnamed polygons «Zona N»', () => {
    const rows = readZoneFile(file(
      feature('  Moderna ', square(-77.05, -12.12)),
      feature(undefined, square(-77.03, -12.12)),
      feature('Ate', { type: 'LineString', coordinates: [[-76.9, -12], [-76.8, -12]] }),
    ));

    expect(rows.map((row) => [row.index, row.name, row.sourceType, row.check.ok])).toEqual([
      [1, 'Moderna', 'Polygon', true],
      [2, 'Zona 2', 'Polygon', true],
      [3, 'Ate', 'LineString', false],
    ]);
  });

  it('accepts a single Feature', () => {
    expect(readZoneFile(JSON.stringify(feature('Sur', square(-77, -12.2))))).toHaveLength(1);
  });

  it.each([
    ['not JSON', 'kml <xml>', 'NOT_JSON'],
    ['a bare geometry', JSON.stringify(square(-77, -12)), 'NOT_GEOJSON'],
    ['no polygons', file(feature('Punto', { type: 'Point', coordinates: [-77, -12] })), 'NO_POLYGONS'],
    ['201 polygons', file(...Array.from({ length: 201 }, (_, i) => feature(`Z${i}`, square(-77 + i * 0.001, -12)))), 'TOO_MANY_POLYGONS'],
  ])('rejects %s', (_label, text, reason) => {
    expect(() => readZoneFile(text)).toThrow(expect.objectContaining({ details: { field: 'file', reason } }));
  });
});

describe('Coverage zone status (RN-ZON-07)', () => {
  const draft = () =>
    CoverageZone.draft({ id: '10000000-0000-4000-8000-000000000001', organizationId: ORG, name: 'Moderna', color: '#16201A', priority: 1, shape: checkShape(), createdAt: NOW });

  function checkShape(x = -77.05, y = -12.12) {
    const checked = checkZoneGeometry(square(x, y));
    if (!checked.ok) throw new Error('fixture shape is invalid');
    return checked.geometry;
  }

  it('is born a draft with only a pending shape and becomes active when published', () => {
    const zone = draft();
    expect([zone.status, zone.geometry, zone.color]).toEqual(['DRAFT', null, '#16201a']);

    const active = zone.publish(NOW);
    expect([active.status, active.pendingGeometry]).toEqual(['ACTIVE', null]);
    expect(active.geometry).toEqual(zone.pendingGeometry);
  });

  it('keeps the published shape until an edited shape is published', () => {
    const active = draft().publish(NOW);
    const edited = active.withShape(checkShape(-77.06, -12.13), NOW);

    expect(edited.geometry).toEqual(active.geometry);
    expect(edited.pendingGeometry).not.toBeNull();
    expect(edited.status).toBe('ACTIVE');
  });

  it('pauses only an active zone and resumes only a paused one', () => {
    const zone = draft();
    expect(() => zone.pause(NOW)).toThrow(CoverageZoneInvariantError);
    const paused = zone.publish(NOW).pause(NOW);
    expect(paused.status).toBe('PAUSED');
    expect(() => paused.pause(NOW)).toThrow(CoverageZoneInvariantError);
    expect(paused.resume(NOW).status).toBe('ACTIVE');
  });

  it('refuses to publish when nothing is pending', () => {
    expect(() => draft().publish(NOW).publish(NOW)).toThrow(/no pending changes/);
  });
});

describe('Coverage zone use cases', () => {
  it('creates a drawn zone as a draft with the next priority and palette colour', async () => {
    const { module } = setup();
    await module.createZone.execute({ organizationId: ORG, name: 'Moderna', geometry: square(-77.05, -12.12) });
    const saved = await module.createZone.execute({ organizationId: ORG, name: 'Centro', geometry: square(-77.2, -12.0) });

    expect(saved.zone).toMatchObject({ name: 'Centro', status: 'DRAFT', priority: 2, color: '#1d5aa0', geometry: null });
    expect(saved.overlaps).toEqual([]);
  });

  it('warns about an overlap but still saves the zone (RN-ZON-06)', async () => {
    const { module } = setup();
    const first = await module.createZone.execute({ organizationId: ORG, name: 'Moderna', geometry: square(-77.05, -12.12) });
    const second = await module.createZone.execute({ organizationId: ORG, name: 'Centro', geometry: square(-77.045, -12.115) });

    expect(second.overlaps).toEqual([{ zoneId: first.zone.id, name: 'Moderna', areaKm2: 0 }]);
    expect((await module.listZones.execute({ organizationId: ORG })).zones).toHaveLength(2);
  });

  it('rejects a repeated name in any letter case', async () => {
    const { module } = setup();
    await module.createZone.execute({ organizationId: ORG, name: 'Moderna', geometry: square(-77.05, -12.12) });

    await expect(module.createZone.execute({ organizationId: ORG, name: 'MODERNA', geometry: square(-77.2, -12) }))
      .rejects.toThrow(CoverageZoneInvariantError);
  });

  it('rejects a shape PostGIS finds invalid', async () => {
    const invalid: ZoneShapeInspector = { inspect: async (): Promise<ShapeInspection[]> => [{ valid: false, areaKm2: 0, overlaps: [] }] };
    const { module } = setup(() => invalid);

    await expect(module.createZone.execute({ organizationId: ORG, name: 'Moderna', geometry: square(-77.05, -12.12) }))
      .rejects.toThrow(expect.objectContaining({ details: { field: 'geometry', reason: 'SELF_INTERSECTION' } }));
  });

  it('stores an edited shape as pending and applies it on publish (RN-ZON-07, RN-ZON-08)', async () => {
    const { module } = setup();
    const { zone } = await module.createZone.execute({ organizationId: ORG, name: 'Moderna', geometry: square(-77.05, -12.12) });
    const published = await module.changeZoneStatus.execute({ organizationId: ORG, zoneId: zone.id, action: 'publish' });

    const edited = await module.updateZone.execute({ organizationId: ORG, zoneId: zone.id, geometry: square(-77.06, -12.13), priority: 3 });
    expect(edited.zone.priority).toBe(3);
    expect(edited.zone.geometry).toEqual(published.zone.geometry);
    expect(edited.zone.pendingGeometry).not.toBeNull();

    const republished = await module.changeZoneStatus.execute({ organizationId: ORG, zoneId: zone.id, action: 'publish' });
    expect(republished.zone.geometry).toEqual(edited.zone.pendingGeometry);
  });

  it('hides zones of other organizations', async () => {
    const { module } = setup();
    const { zone } = await module.createZone.execute({ organizationId: ORG, name: 'Moderna', geometry: square(-77.05, -12.12) });

    expect((await module.listZones.execute({ organizationId: OTHER_ORG })).zones).toEqual([]);
    await expect(module.changeZoneStatus.execute({ organizationId: OTHER_ORG, zoneId: zone.id, action: 'publish' }))
      .rejects.toThrow(/was not found/);
  });

  it('rejects an update without fields', async () => {
    const { module } = setup();
    await expect(module.updateZone.execute({ organizationId: ORG, zoneId: '10000000-0000-4000-8000-000000000009' }))
      .rejects.toThrow(CoverageZoneValidationError);
  });
});

describe('Coverage zone import (RN-ZON-03, RN-ZON-04)', () => {
  const lima = file(
    feature('Moderna', square(-77.05, -12.12)),
    feature('Centro', square(-77.045, -12.115)),
    feature('Sur', { type: 'MultiPolygon', coordinates: [square(-77.02, -12.2).coordinates] }),
    feature('Ate', { type: 'LineString', coordinates: [[-76.9, -12], [-76.8, -12]] }),
    feature('sur', square(-76.95, -12.2)),
  );

  it('previews without saving: new, existing, duplicate in the file and skipped rows', async () => {
    const { module } = setup();
    const existing = await module.createZone.execute({ organizationId: ORG, name: 'Moderna', geometry: square(-77.3, -12.4) });

    const { rows } = await module.previewImport.execute({ organizationId: ORG, file: lima });

    expect(rows.map((row) => [row.name, row.result, row.reason])).toEqual([
      ['Moderna', 'EXISTING', null],
      ['Centro', 'NEW', null],
      ['Sur', 'NEW', null],
      ['Ate', 'SKIPPED', 'NOT_A_POLYGON'],
      ['sur', 'DUPLICATE', null],
    ]);
    expect(rows[0]?.existingZoneId).toBe(existing.zone.id);
    // Centro overlaps the Moderna of the file, not the stored one it would replace.
    expect(rows[1]?.overlaps).toEqual([{ zoneId: null, name: 'Moderna', areaKm2: 0 }]);
    expect((await module.listZones.execute({ organizationId: ORG })).zones).toHaveLength(1);
  });

  it('rejects the import while skipped, repeated or unconfirmed existing rows remain', async () => {
    const { module } = setup();
    await module.createZone.execute({ organizationId: ORG, name: 'Moderna', geometry: square(-77.3, -12.4) });

    await expect(module.importZones.execute({ organizationId: ORG, file: reviewed(JSON.parse(lima).features) }))
      .rejects.toThrow(expect.objectContaining({ details: expect.objectContaining({ field: 'file' }) }));
    await expect(module.importZones.execute({
      organizationId: ORG,
      file: reviewed([feature('Moderna', square(-77.05, -12.12)), feature('Centro', square(-77.2, -12))]),
    })).rejects.toThrow(expect.objectContaining({ details: { field: 'name', names: ['Moderna'] } }));
    expect((await module.listZones.execute({ organizationId: ORG })).zones).toHaveLength(1);
  });

  it('replaces the shape of a confirmed existing zone, creates the rest as drafts and renames a duplicate', async () => {
    const { module } = setup();
    const moderna = await module.createZone.execute({ organizationId: ORG, name: 'Moderna', geometry: square(-77.3, -12.4) });
    await module.changeZoneStatus.execute({ organizationId: ORG, zoneId: moderna.zone.id, action: 'publish' });

    const result = await module.importZones.execute({
      organizationId: ORG,
      file: reviewed([
        feature('Moderna', square(-77.05, -12.12), { replaceExisting: true }),
        feature('Centro', square(-77.045, -12.115)),
        feature('Sur Este', square(-76.95, -12.2)),
      ]),
    });

    expect(result.replaced.map((zone) => [zone.name, zone.status, zone.pendingGeometry !== null])).toEqual([['Moderna', 'ACTIVE', true]]);
    expect(result.created.map((zone) => [zone.name, zone.status, zone.priority])).toEqual([
      ['Centro', 'DRAFT', 2],
      ['Sur Este', 'DRAFT', 3],
    ]);
  });

  it('keeps a record of the import with created, replaced and omitted features (lienzo «Última importación»)', async () => {
    const { module } = setup();
    expect(await module.latestImport.execute({ organizationId: ORG })).toEqual({ import: null });
    await module.createZone.execute({ organizationId: ORG, name: 'Moderna', geometry: square(-77.3, -12.4) });

    const result = await module.importZones.execute({
      organizationId: ORG,
      file: reviewed(
        [feature('Moderna', square(-77.05, -12.12), { replaceExisting: true }), feature('Centro', square(-77.045, -12.115))],
        [{ name: 'Ate', sourceType: 'LineString', reason: 'NOT_A_POLYGON' }, { name: 'Callao', sourceType: 'Polygon', reason: 'LEFT_OUT' }],
        'zonas-courier.kml',
      ),
    });

    const latest = (await module.latestImport.execute({ organizationId: ORG })).import;
    expect(latest).toEqual(result.import);
    expect(latest).toMatchObject({
      fileName: 'zonas-courier.kml', format: 'KML', importedAt: NOW, polygonsRead: 3, created: 1, replaced: 1, omitted: 2,
    });
    expect(latest?.lines.map((line) => [line.name, line.outcome, line.reason])).toEqual([
      ['Moderna', 'REPLACED', null],
      ['Centro', 'CREATED', null],
      ['Ate', 'OMITTED', 'NOT_A_POLYGON'],
      ['Callao', 'OMITTED', 'LEFT_OUT'],
    ]);
    expect((await module.latestImport.execute({ organizationId: OTHER_ORG })).import).toBeNull();
  });

  it('rejects an import without a valid `source` and saves nothing', async () => {
    const { module } = setup();

    await expect(module.importZones.execute({ organizationId: ORG, file: file(feature('Centro', square(-77.2, -12))) }))
      .rejects.toThrow(expect.objectContaining({ details: { field: 'source' } }));
    await expect(module.importZones.execute({
      organizationId: ORG,
      file: reviewed([feature('Centro', square(-77.2, -12))], [{ name: 'Ate', sourceType: 'LineString', reason: 'BROKEN' }]),
    })).rejects.toThrow(CoverageZoneValidationError);
    expect((await module.listZones.execute({ organizationId: ORG })).zones).toEqual([]);
  });
});
