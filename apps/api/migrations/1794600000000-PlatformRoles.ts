import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Platform roles for the ERP Logistic team: SUPERADMIN and SUPPORT.
 *
 * They belong only to the platform organization (`PLATFORM_ORGANIZATION_ID`)
 * and are created by the seed; the ADMIN-only user administration keeps
 * accepting courier roles only. `down` refuses while a platform user exists,
 * because narrowing the check would fail on those rows anyway and deleting
 * accounts is not a migration's call.
 */
export class PlatformRoles1794600000000 implements MigrationInterface {
  name = 'PlatformRoles1794600000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "users" DROP CONSTRAINT "chk_users_role"');
    await queryRunner.query(
      `ALTER TABLE "users" ADD CONSTRAINT "chk_users_role" CHECK ("role" IN ('ADMIN', 'DISPATCHER', 'DRIVER', 'SUPERADMIN', 'SUPPORT'))`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    const rows: { count: string }[] = await queryRunner.query(
      `SELECT count(*) AS "count" FROM "users" WHERE "role" IN ('SUPERADMIN', 'SUPPORT')`,
    );
    if (Number(rows[0]?.count ?? 0) > 0) {
      throw new Error('PlatformRoles down: remove or reassign SUPERADMIN and SUPPORT users first');
    }
    await queryRunner.query('ALTER TABLE "users" DROP CONSTRAINT "chk_users_role"');
    await queryRunner.query(
      `ALTER TABLE "users" ADD CONSTRAINT "chk_users_role" CHECK ("role" IN ('ADMIN', 'DISPATCHER', 'DRIVER'))`,
    );
  }
}
