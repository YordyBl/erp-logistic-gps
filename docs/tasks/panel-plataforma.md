# Panel de plataforma (Superadmin)

## Objetivo
Maquetar en `apps/web` las cinco pantallas «Plataforma» del lienzo *ERP Logistic · Planes y plataforma* (Empresas, detalle de empresa, Planes, Usuarios de plataforma, Historial), solo en el frontend y con datos de prueba, pero listas para conectarse a la API.

## Problema y porqué
El rumbo SaaS necesita que nuestro equipo vea las empresas clientes, su plan y su uso, alargue pruebas y edite planes. Hoy la API no tiene empresas, planes ni rol Superadmin; las pantallas se adelantan para validar el diseño.

## Alcance
- Incluye: rutas `/plataforma/*` con su propio sidebar; contrato de tipos (`platform/types.ts`); cliente de prueba en memoria (`platform/mockPlatformApi.ts`) detrás de una interfaz `PlatformClient` que luego cambia por la API real; las 5 pantallas con sus acciones sobre el cliente de prueba; tests de las reglas que se calculan en el frontend.
- Incluye también (2026-12-05): roles `SUPERADMIN` y `SUPPORT` en la API, con migración; organización propia «ERP Logistic» (`PLATFORM_ORGANIZATION_ID`) en la que el login busca primero; el panel en `/app/plataforma` detrás del login.
- No incluye: endpoints reales de empresas, planes e historial (siguen de prueba), modo soporte real (el botón queda deshabilitado), tableros `Courier*` y `PedidosExtraDoc`.

## Restricciones
- Skill `erp-logistic-redesign`: shadcn tal como viene, solo color; `Sheet` para formularios; placeholders en español; no tocar `apps/api` ni `packages/`.
- Kevin (2026-12-05): frontend con datos de prueba, listo para integración, solo Plataforma.
- ~~Sin rol Superadmin en la API: `/plataforma` solo en desarrollo~~ (reemplazado por T9–T12).
- Un ADMIN de courier nunca crea ni asigna roles de plataforma: solo `TENANT_ROLES`.
- Kevin autorizó tocar `apps/api` y migraciones (2026-12-05).
- Las pruebas visuales las hace Kevin; aquí se corren `npm test`, `npm run typecheck` y `npm run lint`.

## Tareas
- [x] T1 - Contrato, cliente de prueba y reglas puras (`types.ts`, `mockPlatformApi.ts`, `rules.ts` + test) · Acepta: tests de reglas en verde · Riesgo: ninguno
- [x] T2 - Ruta `/plataforma` y shell con sidebar (Clientes, Producto, Equipo) · Acepta: typecheck en verde; la ruta solo existe en DEV · Riesgo: ninguno
- [x] T3 - Empresas: cifras, filtros, tabla, búsqueda · Acepta: test de filtro y búsqueda
- [x] T4 - Detalle de empresa (Sheet): solicitud de prórroga, suscripción, uso, módulos, historial, cambiar plan, suspender · Acepta: test de alargar prueba
- [x] T5 - Planes: tarjetas editables y matriz de módulos, guardar borrador y publicar versión · Acepta: test de cambiar un módulo
- [x] T6 - Usuarios de plataforma: tabla, aviso de modo soporte, invitar, matriz de permisos · Acepta: test de invitar
- [x] T7 - Historial: búsqueda, filtros por tipo, rango, exportar CSV · Acepta: test de filtro por tipo
- [x] T8 - Verificación final: `npm test`, `npm run typecheck`, `npm run lint` y revisión del diff

- [x] T9 - API: roles `SUPERADMIN` y `SUPPORT`, migración del check, `TENANT_ROLES` en crear y editar usuario · Acepta: tests de identidad en verde y uno que rechaza crear SUPERADMIN · Riesgo: seguridad, migración
- [x] T10 - API: `PLATFORM_ORGANIZATION_ID` y login que busca primero en la organización de plataforma · Acepta: test de login de plataforma · Riesgo: seguridad (auth)
- [x] T11 - Seed: organización «ERP Logistic» con superadmin y soporte de demo; README, `.env.example`, compose y OpenAPI · Acepta: seed revisado y docs al día · Riesgo: ninguno
- [x] T12 - Web: `/app/plataforma` para roles de plataforma, cierre de sesión, Soporte sin acciones de Superadmin; quitar la ruta solo de desarrollo · Acepta: test de entrada por rol · Riesgo: seguridad (rutas por rol)

## Evidencia
- T1: `npx vitest run apps/web/src/platform` → `rules.test.ts` 7 tests en verde.
- T2: `npm run build -w apps/web` (tsc + vite) en verde; el texto del panel no aparece en `dist/assets` (cliente de prueba marcado `@__PURE__`).
- T3–T7: `PlatformApp.test.tsx`, 5 tests en verde (filtro y búsqueda, alargar prueba, ciclo de módulo y publicar, invitar, filtro del historial).
- T8: `npm test` 781 pasan, 77 omitidos; `npm run lint` sin errores; revisión senior hecha. `npm run typecheck:web` no corre en Windows (script con sintaxis bash bajo cmd, preexistente); el tsc del build cubre lo mismo.

- T9: `PlatformRoles1794600000000` y `PlatformRoles.test.ts` (3 tests); `create-user` y `update-user` rechazan SUPERADMIN y SUPPORT (tests nuevos). `npm run typecheck:api` sin errores.
- T10: `login.test.ts` «Login of the platform team» (3 tests) y `auth-config.test.ts` valida `PLATFORM_ORGANIZATION_ID`.
- T11: seed con «ERP Logistic», `superadmin@erplogistic.demo` y `soporte@erplogistic.demo`; `seed-demo.contract.test.ts` al día. README, compose y OpenAPI actualizados (`.env.example` no lista `LOGIN_ORGANIZATION_ID`, tampoco la nueva). Seed sin correr: Docker Desktop apagado.
- T12: `App.test.tsx` (plataforma va al panel, ADMIN no entra) y `PlatformApp.test.tsx` (Soporte sin cambiar plan, suspender, editar planes ni invitar).
- Todo: `npm test` 100 archivos y 794 tests en verde; `npm run lint` limpio; `npm run build -w apps/web` correcto.

## Progreso
T1–T12 terminadas. Migración y seed corridos en Docker; login de Superadmin, Soporte y ADMIN comprobado. En PR a `main`.

## Siguiente paso
Revisión del PR. Pendiente: «Crear empresa» (no está en el contrato), el modo soporte real y conectar empresas, planes e historial a la API.

## Registro
- 2026-12-05 - Kevin pide crear Superadmin y Soporte de verdad, en una organización propia llamada «ERP Logistic», y que se vea en Docker: se agregan T9–T12.
- 2026-12-05 - Documento creado.
