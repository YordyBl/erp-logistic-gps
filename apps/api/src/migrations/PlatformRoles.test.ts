import type { QueryRunner } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';

import { PlatformRoles1794600000000 } from '../../migrations/1794600000000-PlatformRoles.js';

const WIDE = `ALTER TABLE "users" ADD CONSTRAINT "chk_users_role" CHECK ("role" IN ('ADMIN', 'DISPATCHER', 'DRIVER', 'SUPERADMIN', 'SUPPORT'))`;
const NARROW = `ALTER TABLE "users" ADD CONSTRAINT "chk_users_role" CHECK ("role" IN ('ADMIN', 'DISPATCHER', 'DRIVER'))`;

describe('PlatformRoles1794600000000', () => {
  it('widens the role check with the platform roles', async () => {
    const query = vi.fn().mockResolvedValue(undefined);
    await new PlatformRoles1794600000000().up({ query } as unknown as QueryRunner);

    expect(query.mock.calls.map(([sql]) => String(sql))).toEqual([
      'ALTER TABLE "users" DROP CONSTRAINT "chk_users_role"',
      WIDE,
    ]);
  });

  it('narrows it back on revert when no platform user exists', async () => {
    const query = vi.fn().mockResolvedValueOnce([{ count: '0' }]).mockResolvedValue(undefined);
    await new PlatformRoles1794600000000().down({ query } as unknown as QueryRunner);

    expect(query.mock.calls.slice(1).map(([sql]) => String(sql))).toEqual([
      'ALTER TABLE "users" DROP CONSTRAINT "chk_users_role"',
      NARROW,
    ]);
  });

  it('refuses to revert while a platform user exists', async () => {
    const query = vi.fn().mockResolvedValueOnce([{ count: '2' }]);
    await expect(new PlatformRoles1794600000000().down({ query } as unknown as QueryRunner))
      .rejects.toThrow(/remove or reassign SUPERADMIN and SUPPORT users first/);
    expect(query).toHaveBeenCalledTimes(1);
  });
});
