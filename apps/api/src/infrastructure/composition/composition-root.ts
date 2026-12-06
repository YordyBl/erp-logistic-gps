import type { DataSource } from 'typeorm';

import type { AuthConfig } from '../../config/config.js';
import type { AppDependencies } from '../../http/app.js';
import type { S3EvidenceObjectStorageConfig } from '../../modules/delivery-execution/infrastructure/S3EvidenceObjectStorage.js';
import { S3EvidenceObjectStorage } from '../../modules/delivery-execution/infrastructure/S3EvidenceObjectStorage.js';
import {
  createDeliveryExecutionModuleFromDataSource,
  type DeliveryExecutionModule,
} from '../../modules/delivery-execution/composition/composition-root.js';
import {
  createCustomersModuleFromDataSource,
  type CustomersModule,
} from '../../modules/customers/composition/composition-root.js';
import {
  createDeliveryOrdersModuleFromDataSource,
  type DeliveryOrdersModule,
} from '../../modules/delivery-orders/composition/composition-root.js';
import { createDeliveryRoutesModule } from '../../modules/delivery-routes/composition/composition-root.js';
import { RoutePlanningTypeOrmStore } from '../dispatch/RoutePlanningTypeOrmStore.js';
import { DriverRouteTypeOrmStore } from '../dispatch/DriverRouteTypeOrmStore.js';
import { DispatchDashboardTypeOrmQuery } from '../dispatch/DispatchDashboardTypeOrmQuery.js';
import { VehicleRouteStatsTypeOrmQuery } from '../dispatch/VehicleRouteStatsTypeOrmQuery.js';
import { OperationsReportTypeOrmQuery } from '../dispatch/OperationsReportTypeOrmQuery.js';
import {
  createDriversModuleFromDataSource,
  type DriversModule,
} from '../../modules/drivers/composition/composition-root.js';
import {
  createIdentityModuleFromDataSource,
  type IdentityModule,
} from '../../modules/identity-and-access/composition/composition-root.js';
import {
  createVehiclesModuleFromDataSource,
  type VehiclesModule,
} from '../../modules/vehicles/composition/composition-root.js';
import { createCoverageZonesModuleFromDataSource } from '../../modules/coverage-zones/composition/composition-root.js';
import { createTariffsModuleFromDataSource, tariffZonesFrom } from '../../modules/tariffs/composition/composition-root.js';

export interface ComposedApiModules {
  readonly deliveryOrders: DeliveryOrdersModule;
  readonly deliveryRoutes: ReturnType<typeof createDeliveryRoutesModule>;
  readonly deliveryExecution?: DeliveryExecutionModule;
  readonly identity: IdentityModule;
  readonly customers: CustomersModule;
  readonly drivers: DriversModule;
  readonly vehicles: VehiclesModule;
  readonly dispatchDashboard: DispatchDashboardTypeOrmQuery;
  readonly vehicleRouteStats: VehicleRouteStatsTypeOrmQuery;
  readonly reports: OperationsReportTypeOrmQuery;
  readonly dependencies: Pick<
    AppDependencies,
    'deliveryOrders' | 'deliveryRoutes' | 'deliveryExecution' | 'dispatchDashboard' | 'vehicleRouteStats' | 'reports' | 'coverageZones' | 'tariffs' | 'auth' | 'catalogs'
  >;
}

/**
 * Process composition root for the HTTP API.
 *
 * Every adapter is explicit: PostgreSQL repositories come from the data source
 * and the security adapters come from validated configuration. There is no
 * in-memory fallback — a wiring mistake makes the process fail at startup
 * instead of silently serving an instance that loses sessions on restart
 * (T1 review finding R1-composition-inmemory-fallback).
 *
 * The identity module is also returned so the process entry point can expose
 * its session policy and reuse adapters (for example a future seed script)
 * without constructing a second module.
 */
export async function composeApiModules(
  dataSource: DataSource,
  authConfig: AuthConfig,
  evidenceStorageConfig?: S3EvidenceObjectStorageConfig,
  options: { readonly routeSimulationEnabled?: boolean } = {},
): Promise<ComposedApiModules> {
  const [deliveryOrders, identity, customers, drivers, vehicles, coverageZones] =
    await Promise.all([
      createDeliveryOrdersModuleFromDataSource(dataSource),
      createIdentityModuleFromDataSource(dataSource, authConfig),
      createCustomersModuleFromDataSource(dataSource),
      createDriversModuleFromDataSource(dataSource),
      createVehiclesModuleFromDataSource(dataSource),
      createCoverageZonesModuleFromDataSource(dataSource),
    ]);
  identity.setDriverAccountLookup({
    isLinkedToDriver: async (organizationId, userId) =>
      (await drivers.accountBindings.findDriverId(organizationId, userId)) !== null,
  });
  const deliveryExecution = evidenceStorageConfig === undefined
    ? undefined
    : await createDeliveryExecutionModuleFromDataSource(
      dataSource,
      new S3EvidenceObjectStorage(evidenceStorageConfig),
    );
  const deliveryRoutes = createDeliveryRoutesModule({
    store: new RoutePlanningTypeOrmStore(dataSource),
    executionStore: new DriverRouteTypeOrmStore(dataSource),
    getDriver: drivers.getDriver, getVehicle: vehicles.getVehicle,
    simulationEnabled: options.routeSimulationEnabled ?? false,
  });
  const tariffs = await createTariffsModuleFromDataSource(dataSource, { zones: tariffZonesFrom(coverageZones.repository) });
  const dispatchDashboard = new DispatchDashboardTypeOrmQuery(dataSource);
  const vehicleRouteStats = new VehicleRouteStatsTypeOrmQuery(dataSource);
  const reports = new OperationsReportTypeOrmQuery(dataSource);

  const dependencies: Pick<
    AppDependencies,
    'deliveryOrders' | 'deliveryRoutes' | 'deliveryExecution' | 'dispatchDashboard' | 'vehicleRouteStats' | 'reports' | 'coverageZones' | 'tariffs' | 'auth' | 'catalogs'
  > = {
    deliveryOrders,
    coverageZones,
    tariffs,
    deliveryRoutes,
    dispatchDashboard,
    vehicleRouteStats,
    reports,
    ...(deliveryExecution === undefined ? {} : { deliveryExecution }),
    auth: {
      ...(authConfig.loginOrganizationId === undefined ? {} : { loginOrganizationId: authConfig.loginOrganizationId }),
      login: identity.login,
      refreshSession: identity.refreshSession,
      logout: identity.logout,
      createUser: identity.createUser,
      listUsers: identity.listUsers,
      updateUser: identity.updateUser,
      resetUserPassword: identity.resetUserPassword,
      users: identity.users,
      tokenService: identity.tokenService,
      cookie: {
        secure: authConfig.cookieSecure,
        maxAgeSeconds: identity.sessionPolicy.refreshTokenTtlSeconds,
      },
      loginRateLimit: authConfig.loginRateLimit,
    },
    catalogs: { customers, drivers, vehicles },
  };

  return {
    deliveryOrders, deliveryRoutes,
    ...(deliveryExecution === undefined ? {} : { deliveryExecution }),
    identity, customers, drivers, vehicles, dispatchDashboard, vehicleRouteStats, reports, dependencies,
  };
}
