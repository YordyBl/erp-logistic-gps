import type { ZodType } from 'zod';

import { CoverageZone } from '../domain/CoverageZone.js';
import { CoverageZoneValidationError } from '../domain/errors.js';
import type { ShapeInspection } from './ports.js';

/** Parses a command at the application boundary into the module's 400 error. */
export function parseCommand<T>(schema: ZodType<T>, input: unknown, message: string): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new CoverageZoneValidationError(message, {
      issues: result.error.issues.map((issue) => ({
        path: issue.path.map((segment) => String(segment)).join('.'),
        message: issue.message,
      })),
    });
  }
  return result.data;
}

/** A drawn shape that PostGIS rejects is a bad request, like any other invalid field. */
export function requireValidShape(inspection: ShapeInspection | undefined): ShapeInspection {
  if (inspection === undefined || !inspection.valid) {
    throw new CoverageZoneValidationError('geometry is not a valid zone shape: SELF_INTERSECTION', {
      field: 'geometry',
      reason: 'SELF_INTERSECTION',
    });
  }
  return inspection;
}

/** Colours a new zone gets in turn when none is chosen (the lienzo's zone palette). */
export const ZONE_PALETTE = ['#0c7a4b', '#1d5aa0', '#b4232f', '#7a2f70', '#e3a008', '#16201a', '#0f766e', '#c2410c'] as const;

/** Defaults for the next new zone: the next free priority number and the next colour. */
export function nextZoneDefaults(existing: readonly CoverageZone[], offset = 0): { priority: number; color: string } {
  const highest = existing.reduce((max, zone) => Math.max(max, zone.priority), 0);
  return {
    priority: Math.min(highest + 1 + offset, 999),
    color: ZONE_PALETTE[(existing.length + offset) % ZONE_PALETTE.length] as string,
  };
}
