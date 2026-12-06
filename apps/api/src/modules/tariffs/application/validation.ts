import type { ZodType } from 'zod';

import { TariffValidationError } from '../domain/errors.js';

/** Parses a command at the application boundary into the module's 400 error. */
export function parseCommand<T>(schema: ZodType<T>, input: unknown, message: string): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new TariffValidationError(message, {
      issues: result.error.issues.map((issue) => ({
        path: issue.path.map((segment) => String(segment)).join('.'),
        message: issue.message,
      })),
    });
  }
  return result.data;
}
