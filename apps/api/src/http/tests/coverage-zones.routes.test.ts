import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { OTHER_ORGANIZATION_ID, buildTestApp } from './support/test-app.js';

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

function square(x: number, y: number, size = 0.01) {
  return { type: 'Polygon', coordinates: [[[x, y], [x + size, y], [x + size, y + size], [x, y + size], [x, y]]] };
}

async function signedIn() {
  const testApp = buildTestApp();
  await testApp.seedOrganization();
  const admin = await testApp.signIn(await testApp.seedUser());
  const dispatcher = await testApp.signIn(
    await testApp.seedUser({ id: '33333333-3333-4333-8333-333333333336', email: 'dispatch@lima.test', role: 'DISPATCHER' }),
  );
  const driver = await testApp.signIn(
    await testApp.seedUser({ id: '33333333-3333-4333-8333-333333333337', email: 'driver@lima.test', role: 'DRIVER' }),
  );
  return { app: testApp.app, testApp, admin, dispatcher, driver };
}

describe('coverage zones routes (RN-ZON-01)', () => {
  it('lets an ADMIN draw, edit and publish a zone', async () => {
    const { app, admin } = await signedIn();

    const created = await request(app).post('/api/v1/coverage-zones').set(bearer(admin))
      .send({ name: 'Moderna', geometry: square(-77.05, -12.12) });
    expect(created.status).toBe(201);
    expect(created.body.data.zone).toMatchObject({ name: 'Moderna', status: 'DRAFT', priority: 1 });
    const zoneId = created.body.data.zone.id as string;

    const edited = await request(app).patch(`/api/v1/coverage-zones/${zoneId}`).set(bearer(admin)).send({ color: '#B4232F' });
    expect(edited.body.data.zone.color).toBe('#b4232f');

    const published = await request(app).post(`/api/v1/coverage-zones/${zoneId}/publish`).set(bearer(admin));
    expect(published.status).toBe(200);
    expect(published.body.data.status).toBe('ACTIVE');

    const again = await request(app).post(`/api/v1/coverage-zones/${zoneId}/publish`).set(bearer(admin));
    expect([again.status, again.body.error.code]).toEqual([409, 'COVERAGE_ZONE_INVARIANT_VIOLATION']);

    const unknown = await request(app).post(`/api/v1/coverage-zones/${zoneId}/delete`).set(bearer(admin));
    expect([unknown.status, unknown.body.error.code]).toEqual([400, 'COVERAGE_ZONE_INVALID_INPUT']);
  });

  it('lets a DISPATCHER read but not write, and keeps a DRIVER out', async () => {
    const { app, admin, dispatcher, driver } = await signedIn();
    await request(app).post('/api/v1/coverage-zones').set(bearer(admin)).send({ name: 'Moderna', geometry: square(-77.05, -12.12) });

    const read = await request(app).get('/api/v1/coverage-zones').set(bearer(dispatcher));
    expect(read.status).toBe(200);
    expect(read.body.data.map((zone: { name: string }) => zone.name)).toEqual(['Moderna']);

    const [write, driverRead] = await Promise.all([
      request(app).post('/api/v1/coverage-zones').set(bearer(dispatcher)).send({ name: 'Sur', geometry: square(-77, -12.2) }),
      request(app).get('/api/v1/coverage-zones').set(bearer(driver)),
    ]);
    expect([write.status, driverRead.status]).toEqual([403, 403]);
  });

  it('does not show or change zones of another organization', async () => {
    const { app, testApp, admin } = await signedIn();
    const created = await request(app).post('/api/v1/coverage-zones').set(bearer(admin))
      .send({ name: 'Moderna', geometry: square(-77.05, -12.12) });
    await testApp.seedOrganization({ id: OTHER_ORGANIZATION_ID, name: 'Callao Cargo' });
    const foreign = await testApp.signIn(await testApp.seedUser({
      id: '33333333-3333-4333-8333-333333333338', organizationId: OTHER_ORGANIZATION_ID, email: 'admin@callao.test',
    }));

    const list = await request(app).get('/api/v1/coverage-zones').set(bearer(foreign));
    const publish = await request(app).post(`/api/v1/coverage-zones/${created.body.data.zone.id}/publish`).set(bearer(foreign));
    expect(list.body.data).toEqual([]);
    expect([publish.status, publish.body.error.code]).toEqual([404, 'COVERAGE_ZONE_NOT_FOUND']);
  });

  it('previews and imports a GeoJSON file sent as application/geo+json', async () => {
    const { app, admin, dispatcher } = await signedIn();
    const file = JSON.stringify({
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', properties: { name: 'Sur' }, geometry: square(-77.02, -12.2) },
        { type: 'Feature', properties: { name: 'Ate' }, geometry: { type: 'LineString', coordinates: [[-76.9, -12], [-76.8, -12]] } },
      ],
    });

    const preview = await request(app).post('/api/v1/coverage-zones/import/preview').set(bearer(admin))
      .set('Content-Type', 'application/geo+json').send(file);
    expect(preview.status).toBe(200);
    expect(preview.body.data.rows.map((row: { name: string; result: string }) => [row.name, row.result]))
      .toEqual([['Sur', 'NEW'], ['Ate', 'SKIPPED']]);

    const asJson = await request(app).post('/api/v1/coverage-zones/import').set(bearer(admin)).send(JSON.parse(file));
    expect([asJson.status, asJson.body.error.code]).toEqual([415, 'COVERAGE_ZONE_IMPORT_UNSUPPORTED_TYPE']);

    const none = await request(app).get('/api/v1/coverage-zones/imports/latest').set(bearer(dispatcher));
    expect([none.status, none.body.data]).toEqual([200, null]);

    const reviewed = JSON.stringify({
      type: 'FeatureCollection',
      features: [JSON.parse(file).features[0]],
      source: { fileName: 'zonas.geojson', format: 'GEOJSON', omitted: [{ name: 'Ate', sourceType: 'LineString', reason: 'NOT_A_POLYGON' }] },
    });
    const imported = await request(app).post('/api/v1/coverage-zones/import').set(bearer(admin))
      .set('Content-Type', 'application/geo+json').send(reviewed);
    expect(imported.status).toBe(201);
    expect(imported.body.data.created.map((zone: { name: string }) => zone.name)).toEqual(['Sur']);

    const latest = await request(app).get('/api/v1/coverage-zones/imports/latest').set(bearer(dispatcher));
    expect(latest.status).toBe(200);
    expect(latest.body.data).toMatchObject({ fileName: 'zonas.geojson', polygonsRead: 1, created: 1, replaced: 0, omitted: 1 });
  });
});
