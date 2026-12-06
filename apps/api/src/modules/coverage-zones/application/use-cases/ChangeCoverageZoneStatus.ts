import { z } from 'zod';

import { CoverageZoneNotFoundError } from '../../domain/errors.js';
import { toCoverageZoneDto, type CoverageZoneDto } from '../dto.js';
import type { Clock, CoverageZoneRepository } from '../ports.js';
import { parseCommand } from '../validation.js';

export const ZONE_STATUS_ACTIONS = ['publish', 'pause', 'resume'] as const;

const commandSchema = z.strictObject({
  organizationId: z.uuid(),
  zoneId: z.uuid(),
  action: z.enum(ZONE_STATUS_ACTIONS),
});

/** Publishes pending changes, pauses or resumes a zone (RN-ZON-07). */
export class ChangeCoverageZoneStatusUseCase {
  constructor(
    private readonly dependencies: { readonly repository: CoverageZoneRepository; readonly clock: Clock },
  ) {}

  async execute(input: unknown): Promise<{ readonly zone: CoverageZoneDto }> {
    const command = parseCommand(commandSchema, input, 'Change coverage zone status request is invalid');
    const { repository, clock } = this.dependencies;
    const zone = await repository.findById(command.organizationId, command.zoneId);
    if (zone === null) {
      throw new CoverageZoneNotFoundError(command.zoneId);
    }

    const now = clock.now();
    const updated =
      command.action === 'publish' ? zone.publish(now) : command.action === 'pause' ? zone.pause(now) : zone.resume(now);

    await repository.save(updated);
    return { zone: toCoverageZoneDto(updated) };
  }
}
