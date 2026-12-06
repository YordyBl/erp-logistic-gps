import { DomainError, type ErrorDetails } from '../../../shared/errors/DomainError.js';

/** Invalid zone input: malformed name, colour, priority or GeoJSON. */
export class CoverageZoneValidationError extends DomainError {
  readonly code = 'COVERAGE_ZONE_INVALID_INPUT';

  constructor(message: string, details?: ErrorDetails) {
    super(message, details);
  }
}

/**
 * The zone does not exist inside the caller organization.
 *
 * Reads are tenant-scoped, so another tenant's id is reported the same way as
 * an unknown one.
 */
export class CoverageZoneNotFoundError extends DomainError {
  readonly code = 'COVERAGE_ZONE_NOT_FOUND';

  constructor(zoneId: string) {
    super(`Coverage zone ${zoneId} was not found`);
  }
}

/** A zone rule was broken: a repeated name or a status change that is not allowed. */
export class CoverageZoneInvariantError extends DomainError {
  readonly code = 'COVERAGE_ZONE_INVARIANT_VIOLATION';

  constructor(message: string, details?: ErrorDetails) {
    super(message, details);
  }
}

/** Single definition of the per-organization, case-insensitive name rule. */
export function coverageZoneNameInUse(name: string): CoverageZoneInvariantError {
  return new CoverageZoneInvariantError(`A coverage zone named ${name} already exists`, {
    field: 'name',
    name,
  });
}
