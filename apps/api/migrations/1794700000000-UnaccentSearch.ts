import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Accent-insensitive search for orders, routes and customers.
 *
 * `unaccent` ships with PostgreSQL's contrib modules and is a trusted
 * extension, so the database owner can create it without superuser rights.
 */
export class UnaccentSearch1794700000000 implements MigrationInterface {
  name = 'UnaccentSearch1794700000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('CREATE EXTENSION IF NOT EXISTS unaccent');
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP EXTENSION IF EXISTS unaccent');
  }
}
