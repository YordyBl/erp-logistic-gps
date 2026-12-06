import 'reflect-metadata';

import type { DataSource } from 'typeorm';

import {
  applyRuntimeTimezone,
  loadAuthConfig,
  loadConfig,
} from '../config/config.js';
import { composeApiModules } from '../infrastructure/composition/composition-root.js';
import { createDataSource } from '../infrastructure/database/data-source.js';
import {
  CryptoIdGenerator,
  type IdentityModule,
} from '../modules/identity-and-access/composition/composition-root.js';
import { User, type PersonName, type UserRole } from '../modules/identity-and-access/domain/entities/User.js';
import { OrganizationEntity } from '../modules/identity-and-access/infrastructure/persistence/entities/OrganizationEntity.js';
import { SystemClock, type Clock } from '../shared/clock.js';

/**
 * Demo seed for Phase 1 (S9).
 *
 * Creates one demo organization plus an ADMIN, a DISPATCHER and a DRIVER user,
 * and the platform organization «ERP Logistic» with a SUPERADMIN and a SUPPORT
 * user, all with documented demo-only credentials. It is a code-only bootstrap path:
 * `registerOrganization` is never exposed over HTTP (T1 review finding
 * R1-002), and the first ADMIN cannot come from the ADMIN-only `createUser`
 * use case because no ADMIN exists yet — the seed is that bootstrap.
 *
 * Wiring is the production composition root, not a test double: PostgreSQL
 * repositories, the Argon2id hasher and the jose token service are the same
 * objects the API uses, so seeded hashes are real and directly usable for
 * login.
 *
 * Idempotency:
 * - the organization is matched by name (oldest first) and registered through
 *   the use case only when it is absent;
 * - each user is matched by email inside that organization and skipped when it
 *   already exists, so a second run neither fails nor duplicates rows.
 *
 * Demo credentials are published in `README.md`; this script must never run
 * against a production database (it refuses when `NODE_ENV=production`).
 */

const DEMO_ORGANIZATION_NAME = 'Lima Demo Logistics';

/** The ERP Logistic team; its id goes to `PLATFORM_ORGANIZATION_ID`. */
const PLATFORM_ORGANIZATION_NAME = 'ERP Logistic';

interface DemoUserSeed {
  readonly role: UserRole;
  readonly email: string;
  readonly password: string;
  readonly name: PersonName;
}

/**
 * Documented demo credentials. The password policy applies (at least 10
 * characters, one letter and one digit), and they are intentionally weak
 * because they are public. Names are fictional demo data.
 */
const DEMO_ADMIN: DemoUserSeed = {
  role: 'ADMIN',
  email: 'admin@demo.lima',
  password: 'Admin-demo-1',
  name: { firstName: 'Carla', paternalSurname: 'Benites', maternalSurname: 'Rojas' },
};

const DEMO_DISPATCHER: DemoUserSeed = {
  role: 'DISPATCHER',
  email: 'dispatcher@demo.lima',
  password: 'Dispatcher-demo-1',
  name: { firstName: 'Óscar', paternalSurname: 'Ramírez', maternalSurname: 'Paredes' },
};

const DEMO_DRIVER: DemoUserSeed = {
  role: 'DRIVER',
  email: 'driver@demo.lima',
  password: 'Driver-demo-1',
  name: { firstName: 'Jorge', paternalSurname: 'Huamán', maternalSurname: 'Quispe' },
};

const DEMO_USERS: readonly DemoUserSeed[] = [
  DEMO_ADMIN,
  DEMO_DISPATCHER,
  DEMO_DRIVER,
];

/**
 * Platform team. The ADMIN-only `createUser` never assigns platform roles, so
 * both are written directly, like the first courier ADMIN.
 */
const PLATFORM_USERS: readonly DemoUserSeed[] = [
  {
    role: 'SUPERADMIN',
    email: 'superadmin@erplogistic.demo',
    password: 'Superadmin-demo-1',
    name: { firstName: 'Luis', paternalSurname: 'Paredes', maternalSurname: null },
  },
  {
    role: 'SUPPORT',
    email: 'soporte@erplogistic.demo',
    password: 'Soporte-demo-1',
    name: { firstName: 'Ana', paternalSurname: 'Torres', maternalSurname: null },
  },
];

interface SeededUser {
  readonly seed: DemoUserSeed;
  readonly created: boolean;
}

function log(message: string): void {
  console.log(`[demo-seed] ${message}`);
}

async function main(): Promise<void> {
  const config = loadConfig();
  applyRuntimeTimezone(config);

  if (config.environment === 'production') {
    throw new Error(
      'refusing to run with NODE_ENV=production: the demo credentials are public',
    );
  }

  // The seed shares the API environment, including the validated auth config:
  // the identity module is composed exactly as the process composes it.
  const authConfig = loadAuthConfig();
  const dataSource = createDataSource(
    config.databaseUrl === undefined ? {} : { url: config.databaseUrl },
  );

  try {
    await dataSource.initialize();
    log('database connection initialized');

    const { identity } = await composeApiModules(dataSource, authConfig);
    const clock = new SystemClock();

    const organization = await ensureOrganization(dataSource, identity, DEMO_ORGANIZATION_NAME);
    log(
      organization.created
        ? `organization created: ${organization.id} ("${DEMO_ORGANIZATION_NAME}")`
        : `organization already present: ${organization.id} ("${DEMO_ORGANIZATION_NAME}")`,
    );

    const admin = await ensureDirectUser(identity, organization.id, DEMO_ADMIN, clock);
    const seeded: SeededUser[] = [{ seed: DEMO_ADMIN, created: admin.created }];

    for (const seed of [DEMO_DISPATCHER, DEMO_DRIVER]) {
      seeded.push(
        await ensureInvitedUser(identity, organization.id, seed, admin.id),
      );
    }

    for (const entry of seeded) {
      log(
        `${entry.seed.email} (${entry.seed.role}) ${
          entry.created ? 'created' : 'already present, left unchanged'
        }`,
      );
    }

    const platform = await ensureOrganization(dataSource, identity, PLATFORM_ORGANIZATION_NAME);
    log(
      platform.created
        ? `organization created: ${platform.id} ("${PLATFORM_ORGANIZATION_NAME}")`
        : `organization already present: ${platform.id} ("${PLATFORM_ORGANIZATION_NAME}")`,
    );
    for (const seed of PLATFORM_USERS) {
      const user = await ensureDirectUser(identity, platform.id, seed, clock);
      log(`${seed.email} (${seed.role}) ${user.created ? 'created' : 'already present, left unchanged'}`);
    }

    printDemoCredentials(organization.id, platform.id);
  } finally {
    if (dataSource.isInitialized) {
      await dataSource.destroy();
      log('database connection closed');
    }
  }
}

interface EnsuredOrganization {
  readonly id: string;
  readonly created: boolean;
}

/**
 * Finds an organization by name, creating it through the bootstrap use case
 * when absent.
 *
 * The port exposes no name lookup and organization names are deliberately not
 * unique, so the seed reads the table directly for this existence check (the
 * oldest match wins) and leaves every write to the use case.
 */
async function ensureOrganization(
  dataSource: DataSource,
  identity: IdentityModule,
  name: string,
): Promise<EnsuredOrganization> {
  const existing = await dataSource
    .getRepository(OrganizationEntity)
    .findOne({
      where: { name },
      order: { createdAt: 'ASC' },
    });

  if (existing !== null) {
    return { id: existing.id, created: false };
  }

  const { organization } = await identity.registerOrganization.execute({ name });

  return { id: organization.id, created: true };
}

interface EnsuredUser {
  readonly id: string;
  readonly created: boolean;
}

/**
 * Writes a user through the domain entity and the repository with the module's
 * real Argon2id hasher.
 *
 * Used for the first ADMIN, because `CreateUserUseCase` requires an existing ADMIN actor,
 * and for the platform team, because no use case assigns platform roles.
 * Dispatchers and drivers are created through the ADMIN-only use case.
 */
async function ensureDirectUser(
  identity: IdentityModule,
  organizationId: string,
  seed: DemoUserSeed,
  clock: Clock,
): Promise<EnsuredUser> {
  const existing = await identity.users.findByEmail(organizationId, seed.email);

  if (existing !== null) {
    await completeMissingName(identity, existing, seed);
    return { id: existing.id, created: false };
  }

  const user = User.create({
    id: new CryptoIdGenerator().nextId(),
    organizationId,
    email: seed.email,
    passwordHash: await identity.passwordHasher.hash(seed.password),
    role: seed.role,
    status: 'active',
    createdAt: clock.now(),
    name: seed.name,
  });

  await identity.users.save(user);

  return { id: user.id, created: true };
}

/** Creates one invited user through the ADMIN-only provisioning use case. */
async function ensureInvitedUser(
  identity: IdentityModule,
  organizationId: string,
  seed: DemoUserSeed,
  actorUserId: string,
): Promise<SeededUser> {
  const existing = await identity.users.findByEmail(organizationId, seed.email);

  if (existing !== null) {
    await completeMissingName(identity, existing, seed);
    return { seed, created: false };
  }

  await identity.createUser.execute({
    organizationId,
    actorUserId,
    email: seed.email,
    password: seed.password,
    role: seed.role,
    firstName: seed.name.firstName,
    paternalSurname: seed.name.paternalSurname,
    maternalSurname: seed.name.maternalSurname,
  });

  return { seed, created: true };
}

/**
 * Accounts seeded before names existed get the demo name; the password, role
 * and status are left as they are.
 */
async function completeMissingName(identity: IdentityModule, user: User, seed: DemoUserSeed): Promise<void> {
  if (user.name !== null) return;
  await identity.users.save(user.with({ name: seed.name }));
  log(`${seed.email}: demo name completed`);
}

/**
 * Prints the documented credentials exactly once, after the seed finishes.
 *
 * Existing accounts are never rewritten, so the block is explicitly not a
 * password reset: a previously seeded account keeps whatever password it has.
 */
function printDemoCredentials(organizationId: string, platformOrganizationId: string): void {
  const rows = [...DEMO_USERS, ...PLATFORM_USERS].map(
    (user) => `  ${user.role.padEnd(10)} ${user.email.padEnd(28)} ${user.password}`,
  ).join('\n');

  console.log(`
==============================================================================
 DEMO CREDENTIALS - DOCUMENTED DEMO ONLY, NOT FOR PRODUCTION
==============================================================================
 organizationId: ${organizationId}   (LOGIN_ORGANIZATION_ID)
 platform:       ${platformOrganizationId}   (PLATFORM_ORGANIZATION_ID)

${rows}

 These values are published in README.md so anyone can sign in to the demo.
 Never run this seed against a production database. Accounts that already
 existed were left untouched and keep their current password.
==============================================================================
`);
}

try {
  await main();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`[demo-seed] failed: ${message}`);
  process.exitCode = 1;
}
