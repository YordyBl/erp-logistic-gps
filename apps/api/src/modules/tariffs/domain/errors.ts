import { DomainError, type ErrorDetails } from '../../../shared/errors/DomainError.js';

/** Invalid tariff input: malformed prices, weight or date. */
export class TariffValidationError extends DomainError {
  readonly code = 'TARIFF_INVALID_INPUT';

  constructor(message: string, details?: ErrorDetails) {
    super(message, details);
  }
}

/** No such version (or no draft, or no current version) inside the caller organization. */
export class TariffNotFoundError extends DomainError {
  readonly code = 'TARIFF_NOT_FOUND';

  constructor(message: string) {
    super(message);
  }
}

/** A tariff rule was broken: a second draft, an early start date or a zone without prices. */
export class TariffInvariantError extends DomainError {
  readonly code = 'TARIFF_INVARIANT_VIOLATION';

  constructor(message: string, details?: ErrorDetails) {
    super(message, details);
  }
}
