import express, { Router, type RequestHandler } from 'express';

import type { CoverageZonesModule } from '../../modules/coverage-zones/composition/composition-root.js';
import { HttpError } from '../errors.js';
import { requireOrganizationId } from '../middleware/organization-resolver.js';
import { requireRole } from '../middleware/require-role.js';

export type CoverageZonesHttpPorts = Pick<
  CoverageZonesModule,
  'listZones' | 'createZone' | 'updateZone' | 'changeZoneStatus' | 'previewImport' | 'importZones' | 'latestImport'
>;

/** RN-ZON-02: files up to 5 MB. Sent as `application/geo+json` so the global 100 kb JSON parser skips them. */
const GEOJSON_FILE_TYPE = 'application/geo+json';
const GEOJSON_FILE_LIMIT = '5mb';

/**
 * HTTP adapters for coverage zones (entrega 2).
 *
 * ADMIN and DISPATCHER read zones; only ADMIN creates, edits, publishes,
 * pauses or imports them (RN-ZON-01). The tenant comes only from the JWT.
 */
export function createCoverageZonesRouter(ports: CoverageZonesHttpPorts, authenticate: RequestHandler): Router {
  const router = Router();
  const readGeoJsonFile = express.text({ type: GEOJSON_FILE_TYPE, limit: GEOJSON_FILE_LIMIT });

  router.use(authenticate);

  router.get('/', requireRole('ADMIN', 'DISPATCHER'), async (_request, response) => {
    const result = await ports.listZones.execute({ organizationId: requireOrganizationId(response) });
    response.status(200).json({ data: result.zones });
  });

  router.get('/imports/latest', requireRole('ADMIN', 'DISPATCHER'), async (_request, response) => {
    const result = await ports.latestImport.execute({ organizationId: requireOrganizationId(response) });
    response.status(200).json({ data: result.import });
  });

  router.post('/', requireRole('ADMIN'), async (request, response) => {
    const result = await ports.createZone.execute({ ...asObject(request.body), organizationId: requireOrganizationId(response) });
    response.status(201).location(`/api/v1/coverage-zones/${result.zone.id}`).json({ data: result });
  });

  router.post('/import/preview', requireRole('ADMIN'), readGeoJsonFile, async (request, response) => {
    const result = await ports.previewImport.execute({
      organizationId: requireOrganizationId(response),
      file: requireGeoJsonFile(request),
    });
    response.status(200).json({ data: result });
  });

  router.post('/import', requireRole('ADMIN'), readGeoJsonFile, async (request, response) => {
    const result = await ports.importZones.execute({
      organizationId: requireOrganizationId(response),
      file: requireGeoJsonFile(request),
    });
    response.status(201).json({ data: result });
  });

  router.patch('/:zoneId', requireRole('ADMIN'), async (request, response) => {
    const result = await ports.updateZone.execute({
      ...asObject(request.body),
      organizationId: requireOrganizationId(response),
      zoneId: request.params.zoneId,
    });
    response.status(200).json({ data: result });
  });

  // `action` is checked by the use case (publish, pause or resume); unknown values are a 400.
  router.post('/:zoneId/:action', requireRole('ADMIN'), async (request, response) => {
    const result = await ports.changeZoneStatus.execute({
      organizationId: requireOrganizationId(response),
      zoneId: request.params.zoneId,
      action: request.params.action,
    });
    response.status(200).json({ data: result.zone });
  });

  return router;
}

/** Spreading the body first lets the route-owned fields (tenant, id) win over anything sent. */
function asObject(body: unknown): Record<string, unknown> {
  return typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
}

function requireGeoJsonFile(request: express.Request): string {
  if (!request.is(GEOJSON_FILE_TYPE) || typeof request.body !== 'string' || request.body.length === 0) {
    throw new HttpError(415, 'COVERAGE_ZONE_IMPORT_UNSUPPORTED_TYPE', `Upload the file as ${GEOJSON_FILE_TYPE}.`);
  }
  return request.body;
}
