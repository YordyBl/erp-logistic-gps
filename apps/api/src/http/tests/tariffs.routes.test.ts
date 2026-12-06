import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { buildTestApp } from './support/test-app.js';

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
/** The test app clock is 2026-10-26T15:00Z, 10:00 in Lima. */
const TODAY = '2026-10-26';

const square = { type: 'Polygon', coordinates: [[[-77.05, -12.12], [-77.04, -12.12], [-77.04, -12.11], [-77.05, -12.11], [-77.05, -12.12]]] };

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
  const app = testApp.app;
  const zone = await request(app).post('/api/v1/coverage-zones').set(bearer(admin)).send({ name: 'Sur', geometry: square });
  const zoneId = zone.body.data.zone.id as string;
  await request(app).post(`/api/v1/coverage-zones/${zoneId}/publish`).set(bearer(admin));
  return { app, admin, dispatcher, driver, zoneId };
}

describe('tariffs routes (RN-TAR-01, RN-TAR-05)', () => {
  it('lets an ADMIN price a draft, publish it and quote with it', async () => {
    const { app, admin, zoneId } = await signedIn();

    const draft = await request(app).post('/api/v1/tariffs/draft').set(bearer(admin));
    expect([draft.status, draft.body.data.stage]).toEqual([201, 'DRAFT']);

    const incomplete = await request(app).post('/api/v1/tariffs/draft/publish').set(bearer(admin)).send({ effectiveFrom: TODAY });
    expect([incomplete.status, incomplete.body.error.code]).toEqual([409, 'TARIFF_INVARIANT_VIOLATION']);

    const prices = { zoneId, upTo1KgCents: 1000, upTo3KgCents: 1100, upTo5KgCents: 1250, upTo10KgCents: 1400, extraKgCents: 120 };
    const surcharges = { codPercentBp: 250, codMinimumCents: 100, retryPercentBp: 5000, returnPercentBp: 10000, outOfWindowCents: 400, fragileCents: 200, sameDayCents: 500 };
    const priced = await request(app).put('/api/v1/tariffs/draft').set(bearer(admin)).send({ prices: [prices], surcharges });
    expect(priced.body.data).toMatchObject({ prices: [prices], surcharges });

    const published = await request(app).post('/api/v1/tariffs/draft/publish').set(bearer(admin)).send({ effectiveFrom: TODAY });
    expect(published.body.data).toMatchObject({ number: 1, stage: 'CURRENT', effectiveFrom: TODAY });

    const quote = await request(app).post('/api/v1/tariffs/quote').set(bearer(admin)).send({ zoneId, weightKg: 6.4, codAmountCents: 10000 });
    expect(quote.body.data).toMatchObject({ versionNumber: 1, bracketUpToKg: 10, codCents: 250, totalCents: 1650 });
  });

  it('discards the draft', async () => {
    const { app, admin } = await signedIn();
    await request(app).post('/api/v1/tariffs/draft').set(bearer(admin));

    const discarded = await request(app).delete('/api/v1/tariffs/draft').set(bearer(admin));
    const again = await request(app).delete('/api/v1/tariffs/draft').set(bearer(admin));
    expect([discarded.status, again.status, again.body.error.code]).toEqual([204, 404, 'TARIFF_NOT_FOUND']);
  });

  it('lets a DISPATCHER read and quote but not edit, and keeps a DRIVER out', async () => {
    const { app, dispatcher, driver, zoneId } = await signedIn();

    const [read, quote, write, driverRead] = await Promise.all([
      request(app).get('/api/v1/tariffs').set(bearer(dispatcher)),
      request(app).post('/api/v1/tariffs/quote').set(bearer(dispatcher)).send({ zoneId, weightKg: 1 }),
      request(app).post('/api/v1/tariffs/draft').set(bearer(dispatcher)),
      request(app).get('/api/v1/tariffs').set(bearer(driver)),
    ]);
    expect([read.status, read.body.data]).toEqual([200, []]);
    expect([quote.status, quote.body.error.code]).toEqual([404, 'TARIFF_NOT_FOUND']);
    expect([write.status, driverRead.status]).toEqual([403, 403]);
  });

  it('answers 400 to a malformed body', async () => {
    const { app, admin, zoneId } = await signedIn();
    const quote = await request(app).post('/api/v1/tariffs/quote').set(bearer(admin)).send({ zoneId, weightKg: '6' });
    expect([quote.status, quote.body.error.code]).toEqual([400, 'TARIFF_INVALID_INPUT']);
  });
});
