import { z } from 'zod';

import { toCoverageZoneDto, type CoverageZoneDto } from '../dto.js';
import type { CoverageZoneRepository } from '../ports.js';
import { parseCommand } from '../validation.js';

const querySchema = z.strictObject({ organizationId: z.uuid() });

/** Every zone of the caller organization, with its published and pending shapes. */
export class ListCoverageZonesUseCase {
  constructor(private readonly dependencies: { readonly repository: CoverageZoneRepository }) {}

  async execute(input: unknown): Promise<{ readonly zones: CoverageZoneDto[] }> {
    const { organizationId } = parseCommand(querySchema, input, 'List coverage zones query is invalid');
    const zones = await this.dependencies.repository.list(organizationId);
    return { zones: zones.map(toCoverageZoneDto) };
  }
}
