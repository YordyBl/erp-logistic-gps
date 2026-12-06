/**
 * Contrato del panel de plataforma (Superadmin y Soporte). Todavía no existe en la API: estos tipos
 * son lo que el frontend espera recibir, y `mockPlatformApi.ts` los sirve mientras tanto.
 * Fechas en ISO 8601; montos en soles.
 */

export type PlanId = 'trial' | 'courier' | 'pro';

/** Cuánto de un módulo incluye un plan. */
export type ModuleLevel = 'full' | 'basic' | 'none';

export interface PlanLimits {
  /** Pedidos confirmados al mes. */
  readonly orders: number;
  /** Porcentaje que se puede pasar del límite de pedidos antes de bloquear (RN-PLA-05). */
  readonly tolerancePercent: number;
  readonly drivers: number;
  readonly webUsers: number;
}

export interface Plan {
  readonly id: PlanId;
  readonly name: string;
  readonly description: string;
  /** Precio al mes; null en la prueba gratis. */
  readonly monthlyPrice: number | null;
  /** Duración de la prueba; null en los planes de pago. */
  readonly trialDays: number | null;
  readonly limits: PlanLimits;
  /** Nivel de cada módulo, por id de módulo. */
  readonly modules: Readonly<Record<string, ModuleLevel>>;
  /** Empresas que hoy están en este plan. */
  readonly companyCount: number;
}

export interface ProductModule {
  readonly id: string;
  readonly name: string;
  readonly description: string;
}

export interface ModuleGroup {
  readonly id: 'operation' | 'money' | 'customers' | 'warehouse' | 'account';
  readonly title: string;
  readonly description: string;
  readonly modules: readonly ProductModule[];
}

/** Los planes se editan juntos: un cambio de precio o límite crea una versión nueva (RN-PLT-05). */
export interface PlanCatalog {
  readonly version: number;
  readonly status: 'draft' | 'published';
  readonly plans: readonly Plan[];
  readonly moduleGroups: readonly ModuleGroup[];
}

export type PlanCatalogInput = Pick<PlanCatalog, 'plans'>;

export type CompanyStatus = 'trial' | 'active' | 'past_due' | 'read_only' | 'suspended';

export interface Company {
  readonly id: string;
  readonly name: string;
  readonly ruc: string;
  readonly createdAt: string;
  readonly planId: PlanId;
  readonly status: CompanyStatus;
  /** Solo mientras está en prueba. */
  readonly trial: {
    readonly startedAt: string;
    readonly endsAt: string;
    /** Prórrogas ya dadas; el máximo es `MAX_TRIAL_EXTENSIONS` (RN-SUS-02). */
    readonly extensionsUsed: number;
  } | null;
  readonly billing: {
    readonly nextChargeAt: string | null;
    readonly pastDueSince: string | null;
    /** Cuándo pasa (o pasó) a solo lectura. */
    readonly readOnlyAt: string | null;
    /** Cuándo se suspende si no paga. */
    readonly suspendAt: string | null;
  };
  /** Uso del mes en curso. */
  readonly usage: { readonly orders: number; readonly drivers: number; readonly webUsers: number };
  readonly admin: { readonly name: string; readonly email: string; readonly phone: string };
  /** Módulos activados fuera del plan, con fecha de fin (RN-PLT-04). */
  readonly moduleOverrides: readonly { readonly moduleId: string; readonly until: string; readonly reason: string }[];
  /** Pedido de más días de prueba sin responder. */
  readonly trialRequest: { readonly requestedAt: string; readonly requestedBy: string; readonly message: string } | null;
}

export type AuditKind = 'trial' | 'plan' | 'support' | 'suspension' | 'module' | 'team';

export interface AuditEvent {
  readonly id: string;
  readonly occurredAt: string;
  readonly kind: AuditKind;
  /** null cuando el evento es de la plataforma misma (por ejemplo, del equipo). */
  readonly company: { readonly id: string; readonly name: string } | null;
  readonly summary: string;
  readonly reason: string | null;
  /** null cuando lo hizo el sistema de forma automática. */
  readonly actor: { readonly name: string; readonly role: string } | null;
}

export type PlatformRole = 'SUPERADMIN' | 'SUPPORT';
export type PlatformUserStatus = 'active' | 'invited' | 'disabled';

export interface PlatformUser {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  readonly role: PlatformRole;
  readonly twoFactorEnabled: boolean;
  readonly lastLoginAt: string | null;
  readonly status: PlatformUserStatus;
}

/** Alguien del equipo dentro de una empresa, en solo lectura. */
export interface SupportSession {
  readonly id: string;
  readonly userName: string;
  readonly company: { readonly id: string; readonly name: string };
  readonly startedAt: string;
  readonly reason: string;
}

export interface PlatformClient {
  listCompanies(): Promise<readonly Company[]>;
  getPlanCatalog(): Promise<PlanCatalog>;
  /** Guarda los planes como borrador o, con `publish`, los publica como versión nueva. */
  savePlanCatalog(input: PlanCatalogInput, options: { readonly publish: boolean }): Promise<PlanCatalog>;
  extendTrial(companyId: string, input: { readonly days: number; readonly reason: string }): Promise<Company>;
  rejectTrialRequest(companyId: string, input: { readonly reason: string }): Promise<Company>;
  changePlan(companyId: string, input: { readonly planId: PlanId; readonly reason: string }): Promise<Company>;
  suspendCompany(companyId: string, input: { readonly reason: string }): Promise<Company>;
  listPlatformUsers(): Promise<readonly PlatformUser[]>;
  invitePlatformUser(input: { readonly name: string; readonly email: string; readonly role: PlatformRole }): Promise<PlatformUser>;
  listSupportSessions(): Promise<readonly SupportSession[]>;
  listAuditEvents(filter?: { readonly companyId?: string }): Promise<readonly AuditEvent[]>;
}
