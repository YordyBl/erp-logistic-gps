# Tarifario general (fase 2 de la entrega 2)

## Objetivo
Que el administrador de cada courier ponga precio a sus zonas por rango de peso, lo guarde como borrador, lo publique con fecha de inicio y simule el flete de un paquete. Es la base del flete del pedido (fase 3).

## Problema y porqué
Con las zonas (fase 1) el sistema sabe dónde cae un punto, pero no cuánto cobrar. Sin tarifario no hay flete en el pedido ni liquidación al emprendedor (entrega 6).

## Alcance
- Incluye: módulo de API `tariffs` (versiones del tarifario general con borrador, publicar con fecha, historial, descartar borrador, cotizar un flete); pantalla `/app/tarifario` con la matriz zona × rango editable, historial de versiones y simulador.
- Incluye también (2026-12-06): recargos y cobros adicionales editables por versión (RN-TAR-04) y la comisión de contraentrega en el simulador.
- No incluye: tarifa especial por cliente (RN-TAR-06), aplicar reintento, devolución, fuera de franja, frágil y mismo día a un pedido (los disparan novedades y pedidos), qué zonas tienen «mismo día», peso volumétrico (RN-TAR-02 solo con peso real), flete en el pedido y ajuste manual (fase 3, RN-TAR-07), simular por dirección (el simulador elige la zona; ubicar la dirección llega con el pedido en la fase 3).

## Restricciones
- Reglas del lienzo: RN-TAR-01, 02, 03 y 05 del tablero «Doc · Reglas · Zonas y tarifario» y la maqueta `project/Tarifario.dc.html` de https://claude.ai/artifact/KVZmQsc8K5rJZnxRti6Njo.
- Decisiones de Kevin: solo peso real (2026-12-05); rangos de peso fijos para todos: hasta 1 kg, 1–3, 3–5, 5–10 y kg adicional sobre 10 (2026-12-06).
- Precios en soles con IGV incluido; se guardan en céntimos (enteros).
- Peso facturable = peso real redondeado al siguiente 0,1 kg. Sobre 10 kg: precio de 5–10 + cada kg adicional o fracción × precio adicional.
- Estados: Borrador → Programada → Vigente → Archivada. Solo se guarda «borrador» o «publicada» con su fecha de inicio; Programada, Vigente y Archivada se deducen de la fecha (no hace falta tarea programada). Un solo borrador por organización. La fecha de inicio no puede ser anterior a hoy (Lima) ni a la de otra versión publicada; con la misma fecha gana el número mayor.
- Para publicar, toda zona activa debe tener precio en los cinco campos (RN-TAR-01).
- Solo `ADMIN` edita y publica; `ADMIN` y `DISPATCHER` leen y simulan.
- Interfaz: skill `erp-logistic-redesign`, sin Geist Mono, inputs normales.
- Las pruebas visuales las hace Kevin; aquí se corren `npm test`, `npm run lint`, typecheck y el build de la web.

## Tareas
- [x] T1 - Migración `tariff_versions` (número por organización, estado, fecha de inicio, precios en JSON, un solo borrador por organización) · Acepta: test de la migración · Riesgo: migración
- [x] T2 - Dominio y casos de uso: versión del tarifario, precios, cálculo del flete, crear borrador (copia la última publicada), editar precios, descartar, publicar, listar con estado deducido, cotizar · Acepta: tests unitarios de cálculo, estados y validación de publicar
- [x] T3 - Repositorio PostgreSQL · Acepta: test de integración (se omite sin `DATABASE_URL`)
- [x] T4 - HTTP `/api/v1/tariffs` con roles y OpenAPI · Acepta: tests de rutas (ADMIN escribe, DISPATCHER lee y cotiza, DRIVER no entra) · Riesgo: seguridad (permisos)
- [x] T5 - Web `/app/tarifario`: «Tarifario» en «Administración», matriz editable con celdas cambiadas marcadas, publicar con fecha, descartar, historial y simulador · Acepta: test de la pantalla; build en verde
- [x] T7 - Recargos y cobros adicionales: guardados en cada versión (comisión de contraentrega % con mínimo, reintento y devolución % del flete base, fuera de franja, frágil y mismo día en S/); obligatorios para publicar; card editable como en el lienzo; el simulador suma la comisión si se escribe un monto a cobrar · Acepta: tests de dominio, rutas y pantalla · Riesgo: migración (se rehace la de T1, aún sin commit)
- [x] T6 - Verificación final: `npm test`, lint, typecheck, build de la web, revisión del diff

## Evidencia
- T1: `TariffVersions.test.ts` 2 tests en verde; migración `1795000000000-TariffVersions` corrida en el Postgres local con `docker compose run --rm --build migrations`.
- T2: `modules/tariffs/tests/tariffs.test.ts` 18 tests en verde (rangos, redondeo a 0,1 kg, kg adicional, un solo borrador, copia de la última publicada, publicar sin precios o con fecha pasada, estados según la fecha, cotizar con vigente o borrador).
- T3: `TariffVersionPostgresRepository.integration.test.ts` 2/2 en verde con `DATABASE_URL` local (5433).
- T4: `http/tests/tariffs.routes.test.ts` 4 tests en verde (ADMIN edita y publica, 409 sin precios, DISPATCHER lee y cotiza, 403 al editar, DRIVER 403, 400 con cuerpo inválido). OpenAPI: mismos 5 errores de YAML que ya tenía, ninguno nuevo. API local reconstruida: `/api/v1/tariffs` responde 401 sin sesión.
- T5: `TariffPage.test.tsx` 5 tests en verde (editar con «antes», guardar y publicar, zonas sin precio, descartar con confirmación, operador solo lectura y simulador).
- T7: migración rehecha en local (revert + run) con la columna `surcharges`; `tariffs.test.ts` (comisión con mínimo, recargos obligatorios para publicar, tope de 100 %, copia al borrador), rutas (`PUT /tariffs/draft`, cotización con `codAmountCents`), integración 2/2 y `TariffPage.test.tsx` 8/8 en verde. `npm test` 878 en verde y 84 omitidos; lint, typecheck y build correctos; API local reconstruida.
- T6: `npm test` 109 archivos, 872 en verde y 84 omitidos; `npm run lint` limpio; `typecheck:root`, `typecheck:api`, `typecheck:contracts` y `tsc -p apps/web/tsconfig.json` sin errores; `npm run build -w apps/web` correcto.

## Progreso
T1–T7 listas y verificadas; falta la prueba visual de Kevin. Sin commits.

## Siguiente paso
Kevin prueba `/app/tarifario` en el navegador; luego commits y PR (base `feat/zonas-cobertura` o `main` cuando entre el PR #4).

## Registro
- 2026-12-06 - Documento creado. Kevin eligió rangos de peso fijos.
- 2026-12-06 - Sin pestañas: «General» e «Historial» van en la misma pantalla (las de cliente son de la fase 4). Las zonas en borrador no aparecen en la matriz. El simulador elige la zona (sin dirección) y usa lo guardado del borrador; los cambios sin guardar no se simulan para no duplicar el cálculo en la web.
- 2026-12-06 - Prueba en Chrome (5173) con admin: publicar sin precios avisa la zona; guardar, simular (6.4 kg → S/ 13.00; 12.3 kg → S/ 16.60), publicar hoy, programar el 31 dic, rechazar fecha anterior y descartar funcionan. Corregido: la tabla mostraba la versión programada en vez de la vigente; el simulador conservaba un resultado viejo tras publicar. Kevin pidió ajustes de diseño: sin header de la app, sin alerts de ancho completo, cards sin subtítulo con cabecera `border-b p-4`, precios guardados como `Input` deshabilitado y `Card` global con 16 px de padding (afecta a todas las pantallas que usan `Card`).
- 2026-12-06 - Kevin pide la card «Recargos y cobros adicionales» editable ya (opción recomendada). Se agrega T7.
- 2026-12-06 - Kevin pidió las pestañas del lienzo: «General» e «Historial de versiones» con `Tabs` de shadcn (variante line). Las de tarifa especial por cliente llegan con esa fase.
