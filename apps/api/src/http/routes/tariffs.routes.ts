import { Router, type RequestHandler } from 'express';

import type { TariffsModule } from '../../modules/tariffs/composition/composition-root.js';
import { requireOrganizationId } from '../middleware/organization-resolver.js';
import { requireRole } from '../middleware/require-role.js';

export type TariffsHttpPorts = TariffsModule;

/**
 * HTTP adapters for the general tariff (entrega 2, fase 2).
 *
 * ADMIN and DISPATCHER read versions and quote a freight; only ADMIN edits,
 * discards or publishes the draft. The tenant comes only from the JWT.
 */
export function createTariffsRouter(ports: TariffsHttpPorts, authenticate: RequestHandler): Router {
  const router = Router();
  router.use(authenticate);

  router.get('/', requireRole('ADMIN', 'DISPATCHER'), async (_request, response) => {
    const result = await ports.listVersions.execute({ organizationId: requireOrganizationId(response) });
    response.status(200).json({ data: result.versions });
  });

  router.post('/quote', requireRole('ADMIN', 'DISPATCHER'), async (request, response) => {
    const result = await ports.quoteFreight.execute({ ...asObject(request.body), organizationId: requireOrganizationId(response) });
    response.status(200).json({ data: result.quote });
  });

  router.post('/draft', requireRole('ADMIN'), async (_request, response) => {
    const result = await ports.createDraft.execute({ organizationId: requireOrganizationId(response) });
    response.status(201).json({ data: result.version });
  });

  router.put('/draft', requireRole('ADMIN'), async (request, response) => {
    const result = await ports.updateDraft.execute({
      ...asObject(request.body),
      organizationId: requireOrganizationId(response),
    });
    response.status(200).json({ data: result.version });
  });

  router.post('/draft/publish', requireRole('ADMIN'), async (request, response) => {
    const result = await ports.publishDraft.execute({ ...asObject(request.body), organizationId: requireOrganizationId(response) });
    response.status(200).json({ data: result.version });
  });

  router.delete('/draft', requireRole('ADMIN'), async (_request, response) => {
    await ports.discardDraft.execute({ organizationId: requireOrganizationId(response) });
    response.status(204).end();
  });

  return router;
}

/** Spreading the body first lets the route-owned tenant win over anything sent. */
function asObject(body: unknown): Record<string, unknown> {
  return typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
}
