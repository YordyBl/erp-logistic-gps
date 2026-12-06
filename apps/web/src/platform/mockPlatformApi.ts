import { formatDateOnly } from '../lib/format.js';
import { canExtendTrial, MAX_TRIAL_EXTENSIONS } from './rules.js';
import type {
  AuditEvent, Company, ModuleGroup, ModuleLevel, Plan, PlanCatalog, PlanId, PlatformClient, PlatformUser, SupportSession,
} from './types.js';

/**
 * Datos de prueba del panel de plataforma, en memoria, hasta que exista la API. Las fechas se
 * calculan desde `now` para que plazos como «quedan 3 días» sigan teniendo sentido cualquier día.
 * Para conectar la API real basta otro objeto que cumpla `PlatformClient`.
 */

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;

/** Quien usa el panel mientras no hay login de plataforma. */
const CURRENT_USER = { name: 'Luis Paredes', role: 'Superadmin' } as const;

const MODULE_GROUPS: readonly ModuleGroup[] = [
  { id: 'operation', title: 'Operación del día', description: 'Lo que ya existe hoy', modules: [
    { id: 'ops', name: 'Pedidos, rutas y despacho', description: 'Crear e importar pedidos, armar rutas y asignar' },
    { id: 'tower', name: 'Torre de control', description: 'Mapa en vivo con la última posición de cada motorizado' },
    { id: 'driver-app', name: 'App del motorizado y seguimiento', description: 'Entrega con foto y enlace para el destinatario' },
    { id: 'incidents', name: 'Novedades', description: 'Motivo, plazo e instrucción por pedido no entregado' },
  ] },
  { id: 'money', title: 'Dinero', description: 'Que el dinero cuadre todos los días', modules: [
    { id: 'cod', name: 'Cobro contraentrega y cierre de caja', description: 'Efectivo, Yape y Plin por pedido; caja por motorizado' },
    { id: 'zones', name: 'Zonas y tarifario', description: 'Flete por zona y peso, con versiones' },
    { id: 'settlements', name: 'Liquidaciones y pagos a motorizados', description: 'Cuenta corriente del emprendedor y extracto del motorizado' },
    { id: 'money-kpi', name: 'Indicadores de dinero', description: 'Recaudo, pendientes, días para pagar' },
    { id: 'profit', name: 'Gastos y rentabilidad', description: 'Cuánto gana el courier por cliente, zona y motorizado' },
  ] },
  { id: 'customers', title: 'Clientes y emprendedores', description: 'Atender sin llamadas ni chats', modules: [
    { id: 'portal', name: 'Portal del emprendedor y ficha comercial', description: 'Sus pedidos, saldo y liquidaciones' },
    { id: 'stores', name: 'Pedidos desde Shopify y Dropi', description: 'Excel va en todos los planes' },
    { id: 'claims', name: 'Reclamos con expediente', description: 'Recorrido, fotos y cobros listos para responder' },
  ] },
  { id: 'warehouse', title: 'Almacén y flota', description: 'Saber dónde está cada paquete', modules: [
    { id: 'warehouse', name: 'Recojos, almacén y etiquetas', description: 'Escaneo en cada tramo y custodia' },
    { id: 'driver-docs', name: 'Ficha regulatoria del motorizado', description: 'Documentos con vencimiento y bloqueo' },
    { id: 'shalom', name: 'Envíos a provincia con Shalom', description: 'Entrega en agencia como una parada más' },
  ] },
  { id: 'account', title: 'Cuenta y marca', description: 'Para empresas con más equipo', modules: [
    { id: 'roles', name: 'Roles personalizables', description: 'Crear un rol a partir de otro' },
    { id: 'branding', name: 'Varios almacenes y marca propia', description: 'Logo y color del courier en el seguimiento' },
  ] },
];

/** Nivel de cada módulo en Prueba gratis, Courier y Pro, en ese orden. */
const MODULE_LEVELS: Readonly<Record<string, readonly [ModuleLevel, ModuleLevel, ModuleLevel]>> = {
  ops: ['full', 'full', 'full'],
  tower: ['full', 'full', 'full'],
  'driver-app': ['full', 'full', 'full'],
  incidents: ['none', 'full', 'full'],
  cod: ['basic', 'full', 'full'],
  zones: ['none', 'full', 'full'],
  settlements: ['none', 'full', 'full'],
  'money-kpi': ['none', 'basic', 'full'],
  profit: ['none', 'none', 'full'],
  portal: ['none', 'full', 'full'],
  stores: ['none', 'none', 'full'],
  claims: ['none', 'none', 'full'],
  warehouse: ['none', 'full', 'full'],
  'driver-docs': ['none', 'full', 'full'],
  shalom: ['none', 'none', 'full'],
  roles: ['none', 'none', 'full'],
  branding: ['none', 'none', 'full'],
};

const PLAN_ORDER: readonly PlanId[] = ['trial', 'courier', 'pro'];

function modulesFor(planId: PlanId): Record<string, ModuleLevel> {
  const index = PLAN_ORDER.indexOf(planId);
  return Object.fromEntries(Object.entries(MODULE_LEVELS).map(([id, levels]) => [id, levels[index] ?? 'none']));
}

type StoredPlan = Omit<Plan, 'companyCount'>;

const PLANS: readonly StoredPlan[] = [
  {
    id: 'trial', name: 'Prueba gratis', monthlyPrice: null, trialDays: 14, modules: modulesFor('trial'),
    description: 'Para que el courier pruebe lo esencial con su equipo. Solo la plataforma la alarga, hasta 2 veces.',
    limits: { orders: 300, tolerancePercent: 10, drivers: 3, webUsers: 2 },
  },
  {
    id: 'courier', name: 'Courier', monthlyPrice: 290, trialDays: null, modules: modulesFor('courier'),
    description: 'Para el courier que cobra contraentrega y liquida a sus emprendedores.',
    limits: { orders: 2000, tolerancePercent: 10, drivers: 15, webUsers: 5 },
  },
  {
    id: 'pro', name: 'Pro', monthlyPrice: 790, trialDays: null, modules: modulesFor('pro'),
    description: 'Para el courier que crece: tiendas conectadas, provincia, rentabilidad y reclamos.',
    limits: { orders: 8000, tolerancePercent: 10, drivers: 50, webUsers: 15 },
  },
];

const NO_BILLING: Company['billing'] = { nextChargeAt: null, pastDueSince: null, readOnlyAt: null, suspendAt: null };

function seedCompanies(at: (days: number, minutes?: number) => string): Company[] {
  const base = (id: string, name: string, ruc: string, admin: Company['admin']) => ({
    id, name, ruc, admin, createdAt: at(-40), moduleOverrides: [], trialRequest: null, trial: null, billing: NO_BILLING,
  });
  const trial = (startedDaysAgo: number, endsInDays: number, extensionsUsed: number): Company['trial'] => (
    { startedAt: at(-startedDaysAgo), endsAt: at(endsInDays), extensionsUsed }
  );
  return [
    {
      ...base('cmp-rapido-sur', 'Rápido Sur Courier', '20612345671', { name: 'Martín Flores', email: 'martin@rapidosur.demo', phone: '900 000 201' }),
      createdAt: at(-8), planId: 'trial', status: 'trial', trial: trial(8, 6, 0),
      usage: { orders: 214, drivers: 3, webUsers: 2 },
      trialRequest: { requestedAt: at(0, -90), requestedBy: 'Martín Flores · administrador', message: 'Queremos sumar a un cuarto motorizado y ver una semana completa de cobros antes de decidir.' },
    },
    {
      ...base('cmp-rimac', 'Envíos Rímac Express', '20605544332', { name: 'Juan Ramos', email: 'juan@enviosrimac.demo', phone: '900 000 202' }),
      planId: 'courier', status: 'active', billing: { ...NO_BILLING, nextChargeAt: at(1) },
      usage: { orders: 1830, drivers: 14, webUsers: 4 },
    },
    {
      ...base('cmp-motoentrega', 'MotoEntrega Lima', '20598877661', { name: 'Sofía Ríos', email: 'sofia@motoentrega.demo', phone: '900 000 203' }),
      planId: 'courier', status: 'active', billing: { ...NO_BILLING, nextChargeAt: at(5) },
      usage: { orders: 1120, drivers: 12, webUsers: 3 },
      moduleOverrides: [{ moduleId: 'shalom', until: at(10), reason: 'Demo para decidir si sube a Pro' }],
    },
    {
      ...base('cmp-los-olivos', 'Courier Los Olivos', '10456789012', { name: 'Rosa Quispe', email: 'rosa@losolivos.demo', phone: '900 000 214' }),
      createdAt: at(-25), planId: 'trial', status: 'trial', trial: trial(25, 3, 1),
      usage: { orders: 288, drivers: 3, webUsers: 2 },
      moduleOverrides: [{ moduleId: 'settlements', until: at(3), reason: 'Demo con su emprendedor más grande' }],
      trialRequest: { requestedAt: at(0, -45), requestedBy: 'Rosa Quispe · administradora', message: 'Recién conectamos a nuestros tres motorizados y queremos probar un cierre de caja completo antes de pagar.' },
    },
    {
      ...base('cmp-chorrillos', 'Paquetería Chorrillos', '20587766554', { name: 'Elena Cárdenas', email: 'elena@chorrillos.demo', phone: '900 000 205' }),
      planId: 'courier', status: 'past_due',
      billing: { nextChargeAt: null, pastDueSince: at(-3), readOnlyAt: at(4), suspendAt: at(34) },
      usage: { orders: 960, drivers: 9, webUsers: 3 },
    },
    {
      ...base('cmp-callao', 'Entregas Callao Puerto', '20611223344', { name: 'Raúl Medina', email: 'raul@callaopuerto.demo', phone: '900 000 206' }),
      planId: 'courier', status: 'active', billing: { ...NO_BILLING, nextChargeAt: at(8) },
      usage: { orders: 1240, drivers: 11, webUsers: 5 },
    },
    {
      ...base('cmp-surco', 'Reparto Surco Go', '20609988771', { name: 'Gabriela Soto', email: 'gabriela@surcogo.demo', phone: '900 000 207' }),
      planId: 'pro', status: 'active', billing: { ...NO_BILLING, nextChargeAt: at(2) },
      usage: { orders: 7410, drivers: 44, webUsers: 12 },
    },
    {
      ...base('cmp-san-miguel', 'Mensajería San Miguel', '20577665543', { name: 'Hugo Paz', email: 'hugo@sanmiguel.demo', phone: '900 000 208' }),
      createdAt: at(-3), planId: 'trial', status: 'trial', trial: trial(3, 11, 0),
      usage: { orders: 96, drivers: 2, webUsers: 1 },
    },
    {
      ...base('cmp-rutas-este', 'Rutas del Este', '20566554432', { name: 'Nora Villa', email: 'nora@rutasdeleste.demo', phone: '900 000 209' }),
      planId: 'courier', status: 'read_only',
      billing: { nextChargeAt: null, pastDueSince: at(-10), readOnlyAt: at(-3), suspendAt: at(13) },
      usage: { orders: 0, drivers: 0, webUsers: 2 },
    },
    {
      ...base('cmp-pueblo-libre', 'Courier Pueblo Libre', '10423456781', { name: 'Iván Rojas', email: 'ivan@pueblolibre.demo', phone: '900 000 210' }),
      createdAt: at(-12), planId: 'trial', status: 'trial', trial: trial(12, 2, 0),
      usage: { orders: 141, drivers: 3, webUsers: 2 },
    },
  ];
}

function seedEvents(at: (days: number, minutes?: number) => string): AuditEvent[] {
  const company = (id: string, name: string) => ({ id, name });
  const ROSA = { name: 'Rosa Quispe', role: 'Administradora del courier' };
  const ANA = { name: 'Ana Torres', role: 'Soporte' };
  const CARMEN = { name: 'Carmen Salas', role: 'Superadmin' };
  return [
    { id: 'ev-1', occurredAt: at(0, -45), kind: 'trial', company: company('cmp-los-olivos', 'Courier Los Olivos'), summary: 'pidió 7 días más de prueba', reason: '«Queremos probar un cierre de caja completo antes de pagar»', actor: ROSA },
    { id: 'ev-2', occurredAt: at(0, -40), kind: 'support', company: company('cmp-rimac', 'Envíos Rímac Express'), summary: 'entró en modo soporte · solo lectura', reason: 'Motivo: «No cuadra la caja de ayer» · sigue dentro', actor: ANA },
    { id: 'ev-3', occurredAt: at(0, -90), kind: 'trial', company: company('cmp-rapido-sur', 'Rápido Sur Courier'), summary: 'pidió 7 días más de prueba', reason: '«Queremos ver una semana completa de cobros antes de decidir»', actor: { name: 'Martín Flores', role: 'Administrador del courier' } },
    { id: 'ev-4', occurredAt: at(0, -180), kind: 'team', company: null, summary: 'invitó a Diego Vargas como Soporte', reason: 'Refuerzo para diciembre', actor: CURRENT_USER },
    { id: 'ev-5', occurredAt: at(-1, -300), kind: 'suspension', company: company('cmp-rutas-este', 'Rutas del Este'), summary: 'pasó a solo lectura', reason: 'Pago vencido hace 7 días (RN-SUS-05) · automático', actor: null },
    { id: 'ev-6', occurredAt: at(-1, -420), kind: 'plan', company: company('cmp-rimac', 'Envíos Rímac Express'), summary: 'subió de Prueba gratis a Courier', reason: 'Cobro proporcional del mes', actor: { name: 'Juan Ramos', role: 'Administrador del courier' } },
    { id: 'ev-7', occurredAt: at(-1, -600), kind: 'support', company: company('cmp-san-miguel', 'Mensajería San Miguel'), summary: 'salió del modo soporte tras 18 min', reason: 'Motivo: «Ayuda para importar el primer Excel»', actor: ANA },
    { id: 'ev-8', occurredAt: at(-1, -640), kind: 'module', company: company('cmp-motoentrega', 'MotoEntrega Lima'), summary: `activó Envíos a provincia con Shalom hasta el ${formatDateOnly(at(10))}`, reason: 'Demo para decidir si sube a Pro', actor: CARMEN },
    { id: 'ev-9', occurredAt: at(-11), kind: 'trial', company: company('cmp-los-olivos', 'Courier Los Olivos'), summary: 'prueba alargada 14 días', reason: 'Prórroga 1 de 2 · «Migración de datos desde Excel»', actor: ANA },
    { id: 'ev-10', occurredAt: at(-11, -90), kind: 'trial', company: company('cmp-chorrillos', 'Paquetería Chorrillos'), summary: 'solicitud de más días rechazada', reason: 'Ya usó sus 2 prórrogas', actor: CARMEN },
    { id: 'ev-11', occurredAt: at(-11, -180), kind: 'team', company: null, summary: 'desactivó a Pedro Quispe', reason: 'Dejó el equipo', actor: CARMEN },
    { id: 'ev-12', occurredAt: at(-15), kind: 'module', company: company('cmp-los-olivos', 'Courier Los Olivos'), summary: `activó Liquidaciones y pagos a motorizados hasta el ${formatDateOnly(at(3))}`, reason: 'Demo con su emprendedor más grande', actor: { name: 'Luis Paredes', role: 'Superadmin' } },
    { id: 'ev-13', occurredAt: at(-18), kind: 'support', company: company('cmp-los-olivos', 'Courier Los Olivos'), summary: 'modo soporte, 25 min, solo lectura', reason: 'Motivo: «Ayuda para importar pedidos»', actor: ANA },
    { id: 'ev-14', occurredAt: at(-25), kind: 'trial', company: company('cmp-los-olivos', 'Courier Los Olivos'), summary: 'alta de la empresa y comienzo de la prueba de 14 días', reason: 'Registro desde el sitio', actor: null },
  ];
}

function seedUsers(at: (days: number, minutes?: number) => string): PlatformUser[] {
  return [
    { id: 'pu-luis', name: 'Luis Paredes', email: 'luis@erplogistic.demo', role: 'SUPERADMIN', twoFactorEnabled: true, lastLoginAt: at(0, -170), status: 'active' },
    { id: 'pu-carmen', name: 'Carmen Salas', email: 'carmen@erplogistic.demo', role: 'SUPERADMIN', twoFactorEnabled: true, lastLoginAt: at(-1, -200), status: 'active' },
    { id: 'pu-ana', name: 'Ana Torres', email: 'ana@erplogistic.demo', role: 'SUPPORT', twoFactorEnabled: true, lastLoginAt: at(0, -40), status: 'active' },
    { id: 'pu-diego', name: 'Diego Vargas', email: 'diego@erplogistic.demo', role: 'SUPPORT', twoFactorEnabled: false, lastLoginAt: null, status: 'invited' },
    { id: 'pu-pedro', name: 'Pedro Quispe', email: 'pedro@erplogistic.demo', role: 'SUPPORT', twoFactorEnabled: true, lastLoginAt: at(-50), status: 'disabled' },
  ];
}

export class PlatformActionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PlatformActionError';
  }
}

export function createMockPlatformClient({ now = Date.now(), delayMs = 250 }: { readonly now?: number; readonly delayMs?: number } = {}): PlatformClient {
  const at = (days: number, minutes = 0) => new Date(now + days * DAY_MS + minutes * MINUTE_MS).toISOString();
  let companies = seedCompanies(at);
  let events = seedEvents(at);
  let users = seedUsers(at);
  let plans: readonly StoredPlan[] = PLANS;
  let version = 1;
  let status: PlanCatalog['status'] = 'draft';
  let eventSeq = events.length;
  const sessions: readonly SupportSession[] = [
    { id: 'ss-1', userName: 'Ana Torres', company: { id: 'cmp-rimac', name: 'Envíos Rímac Express' }, startedAt: at(0, -40), reason: 'No cuadra la caja de ayer' },
  ];

  const respond = <T>(value: T) => new Promise<T>((resolve) => { setTimeout(() => resolve(value), delayMs); });

  function record(event: Omit<AuditEvent, 'id' | 'occurredAt' | 'actor'>): void {
    eventSeq += 1;
    events = [{ ...event, id: `ev-${eventSeq}`, occurredAt: new Date().toISOString(), actor: CURRENT_USER }, ...events];
  }

  function findCompany(id: string): Company {
    const company = companies.find((candidate) => candidate.id === id);
    if (company === undefined) throw new PlatformActionError('La empresa ya no existe.');
    return company;
  }

  function saveCompany(next: Company): Company {
    companies = companies.map((company) => (company.id === next.id ? next : company));
    return next;
  }

  const catalog = (): PlanCatalog => ({
    version, status, moduleGroups: MODULE_GROUPS,
    plans: plans.map((plan) => ({ ...plan, companyCount: companies.filter((company) => company.planId === plan.id).length })),
  });

  return {
    listCompanies: () => respond(companies),
    getPlanCatalog: () => respond(catalog()),

    savePlanCatalog(input, { publish }) {
      // `companyCount` lo recalcula `catalog()`; el que llega se ignora.
      plans = input.plans;
      if (publish) {
        version += 1;
        status = 'published';
        record({ kind: 'plan', company: null, summary: `publicó la versión ${version} de los planes`, reason: 'Las empresas reciben aviso antes de migrar (RN-PLT-05)' });
      } else {
        status = 'draft';
      }
      return respond(catalog());
    },

    extendTrial(companyId, { days, reason }) {
      const company = findCompany(companyId);
      if (!canExtendTrial(company) || company.trial === null) {
        return Promise.reject(new PlatformActionError('Esta empresa ya no puede alargar su prueba.'));
      }
      const endsAt = new Date(Date.parse(company.trial.endsAt) + days * DAY_MS).toISOString();
      const extensionsUsed = company.trial.extensionsUsed + 1;
      record({
        kind: 'trial', company: { id: company.id, name: company.name },
        summary: `prueba alargada ${days} días, hasta el ${formatDateOnly(endsAt)}`, reason: `Prórroga ${extensionsUsed} de ${MAX_TRIAL_EXTENSIONS} · «${reason}»`,
      });
      return respond(saveCompany({ ...company, trial: { ...company.trial, endsAt, extensionsUsed }, trialRequest: null }));
    },

    rejectTrialRequest(companyId, { reason }) {
      const company = findCompany(companyId);
      record({ kind: 'trial', company: { id: company.id, name: company.name }, summary: 'solicitud de más días rechazada', reason });
      return respond(saveCompany({ ...company, trialRequest: null }));
    },

    changePlan(companyId, { planId, reason }) {
      const company = findCompany(companyId);
      const from = plans.find((plan) => plan.id === company.planId)?.name ?? company.planId;
      const to = plans.find((plan) => plan.id === planId)?.name ?? planId;
      record({ kind: 'plan', company: { id: company.id, name: company.name }, summary: `cambió de ${from} a ${to}`, reason });
      const leavesTrial = planId !== 'trial';
      return respond(saveCompany({
        ...company, planId,
        status: leavesTrial && company.status === 'trial' ? 'active' : company.status,
        trial: leavesTrial ? null : company.trial,
        trialRequest: leavesTrial ? null : company.trialRequest,
        billing: leavesTrial && company.status === 'trial' ? { ...NO_BILLING, nextChargeAt: at(30) } : company.billing,
      }));
    },

    suspendCompany(companyId, { reason }) {
      const company = findCompany(companyId);
      record({ kind: 'suspension', company: { id: company.id, name: company.name }, summary: 'fue suspendida', reason });
      return respond(saveCompany({ ...company, status: 'suspended', trialRequest: null }));
    },

    listPlatformUsers: () => respond(users),

    invitePlatformUser({ name, email, role }) {
      if (users.some((user) => user.email.toLowerCase() === email.toLowerCase())) {
        return Promise.reject(new PlatformActionError('Ya hay un usuario de plataforma con ese correo.'));
      }
      const user: PlatformUser = { id: `pu-${users.length + 1}`, name, email, role, twoFactorEnabled: false, lastLoginAt: null, status: 'invited' };
      users = [...users, user];
      record({ kind: 'team', company: null, summary: `invitó a ${name} como ${role === 'SUPERADMIN' ? 'Superadmin' : 'Soporte'}`, reason: null });
      return respond(user);
    },

    listSupportSessions: () => respond(sessions),

    listAuditEvents(filter = {}) {
      const list = filter.companyId === undefined ? events : events.filter((event) => event.company?.id === filter.companyId);
      return respond([...list].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt)));
    },
  };
}

/** Una sola instancia para toda la sesión: los cambios se mantienen al moverse entre pantallas. */
export const platformApi: PlatformClient = createMockPlatformClient();
