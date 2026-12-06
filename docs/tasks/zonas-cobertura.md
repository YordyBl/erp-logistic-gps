# Zonas de cobertura (fase 1 de la entrega 2)

## Objetivo
Que el administrador de cada courier defina sus zonas de reparto como polígonos en el mapa (dibujándolas o importándolas de un GeoJSON), las publique o pause, y que el sistema sepa en qué zona cae un punto. Es la base del tarifario (fase 2) y del flete del pedido (fase 3).

## Problema y porqué
Hoy el ERP solo conoce el distrito como texto libre. Sin zonas no se puede calcular el flete, ni avisar que un pedido está fuera de cobertura, ni liquidar al emprendedor o al motorizado (entregas 6 y 7). Los couriers trabajan con zonas propias que no coinciden con los distritos, y muchas ya las tienen dibujadas en Google My Maps.

## Alcance
- Incluye: PostGIS en la base; módulo de API `coverage-zones` (crear dibujando, editar nombre, color, prioridad y geometría, publicar, pausar, reactivar, listar, ver, importar GeoJSON con vista previa, exportar GeoJSON, buscar la zona de un punto); pantalla `/app/zonas` con mapa MapLibre para dibujar y editar, lista de zonas y Sheet de importación.
- No incluye: KMZ (se pide exportar como KML), tarifario (fase 2), asignar zona y flete al pedido y la marca de «pendiente» (fase 3), recalcular pedidos (RN-ZON-08), peso volumétrico.

## Restricciones
- Reglas del lienzo: RN-ZON-01…09 (tablero «Doc · Reglas · Zonas y tarifario» de https://claude.ai/artifact/KVZmQsc8K5rJZnxRti6Njo).
- Decisiones de Kevin (2026-12-05): PostGIS en la base; solo GeoJSON en la v1; solo peso real; pedido sin ubicación o peso se crea igual y queda pendiente (fase 3).
- Solo `ADMIN` crea, edita, publica o pausa zonas (RN-ZON-01); `ADMIN` y `DISPATCHER` las leen.
- Formato: GeoJSON `FeatureCollection` o `Feature` con `Polygon` o `MultiPolygon`, WGS84; máximo 5 MB y 200 polígonos; anillos cerrados, válidos (sin auto-intersección, lo decide `ST_IsValid`) y con al menos 3 vértices distintos; puntos y líneas se omiten y se informan; sin `name` se usa «Zona N» (RN-ZON-02, 03).
- Nombre repetido al importar: reemplazar geometría, crear con otro nombre u omitir (RN-ZON-04).
- Solape permitido con aviso; gana el menor número de prioridad (RN-ZON-06).
- Las zonas nacen en Borrador; editar la geometría de una zona activa queda pendiente hasta publicar (RN-ZON-07 y nota del mapa en la maqueta).
- Interfaz: skill `erp-logistic-redesign` (shadcn tal como viene, Sheet para formularios, modo claro).
- Las pruebas visuales las hace Kevin; aquí se corren `npm test`, `npm run typecheck`, `npm run lint` y el build de la web.

## Tareas
- [x] T1 - PostGIS: imagen `postgis/postgis` (16) en `docker-compose.yml` y CI; ADR-002 ratifica PostGIS; migración con `CREATE EXTENSION postgis` y tabla `coverage_zones` (geometría vigente y pendiente, índice GiST, nombre único por organización) · Acepta: test de la migración en verde · Riesgo: migración, entorno
- [x] T2 - Dominio y casos de uso: entidad `CoverageZone` (estados Borrador → Activa ⇄ Pausada, prioridad, color), validación del GeoJSON, crear, editar, publicar, pausar, reactivar, listar, ver, exportar y zona de un punto · Acepta: tests unitarios de estados y validación
- [x] T3 - Importación: vista previa sin guardar (polígonos leídos, omitidos con motivo, nombres repetidos, solapes con área) y confirmación con la decisión de cada fila · Acepta: tests de la vista previa y de las tres decisiones de RN-ZON-04
- [x] T4 - Repositorio TypeORM + PostGIS (`ST_IsValid`, `ST_Covers`, `ST_Intersects`, área) · Acepta: test de integración con la regla de prioridad y el solape · Riesgo: ninguno test sin base (se omite si no hay `DATABASE_URL`)
- [x] T5 - HTTP `/api/v1/coverage-zones` con roles y OpenAPI · Acepta: tests de rutas (ADMIN escribe, DISPATCHER lee, DRIVER no entra) · Riesgo: seguridad (permisos)
- [x] T6 - Web `/app/zonas`: «Zonas» en el grupo «Administración» del sidebar, mapa con zonas, lista con estado y prioridad, dibujar y editar vértices, publicar, pausar · Acepta: test de la pantalla con cliente de prueba; build en verde · Riesgo: dependencia nueva para dibujar en MapLibre
- [x] T7 - Web: Sheet de importación (archivo, revisar, crear) y exportar GeoJSON · Acepta: test de importar con una fila omitida y un nombre repetido
- [x] T9 - «Última importación» (lienzo Zonas): la API guarda cada importación (archivo, formato, filas creadas, reemplazadas y omitidas con su motivo) en `coverage_zone_imports`, en la misma transacción que las zonas; `GET /coverage-zones/imports/latest`; la web muestra el resumen bajo la lista y el detalle en un panel · Acepta: tests de caso de uso, ruta, migración, integración y pantalla · Riesgo: migración, contrato (el import exige `source`)
- [ ] T8 - Verificación final: `npm test`, `npm run typecheck`, `npm run lint`, build de la web, revisión del diff

## Evidencia
- T1: `CoverageZones.test.ts` 2 tests en verde. Imagen `postgis/postgis:16-3.5-alpine` (tag verificado con `docker manifest inspect`) en `docker-compose.yml` y CI; ADR-002 §5, ADR-006, `data-model.md` y README al día. Migración sin correr contra una base real: el contenedor local sigue con `postgres:16-alpine`.
- T2–T3: `modules/coverage-zones/tests/coverage-zones.test.ts` 26 tests en verde (geometría, archivo, estados, casos de uso, vista previa e importación con reemplazo).
- T4: Postgres recreado con `postgis/postgis:16-3.5-alpine` sobre el mismo volumen (datos intactos) y migraciones corridas con `docker compose run --rm --build migrations`. Con `DATABASE_URL` local, `CoverageZonePostgisRepository.integration.test.ts` 4 tests en verde; el primer intento falló por redondeo en el fixture (`-77.05 + 0.01`), corregido. API reconstruida (`docker compose up -d --build api`): `/api/v1/coverage-zones` responde 401 sin sesión, antes 404.
- T5: `http/tests/coverage-zones.routes.test.ts` 4 tests en verde (ADMIN escribe, DISPATCHER lee, DRIVER 403, otra organización 404, importación con `application/geo+json` y 415 sin él). OpenAPI ampliado; el archivo ya tenía 5 errores de YAML antes de este cambio (líneas 584, 1834, 2439, 3326 de `main`), no agrega ninguno.
- T6–T7: `terra-draw` 1.40 y `terra-draw-maplibre-gl-adapter` 1.5 (MIT, sin dependencias; `npm audit` no les marca nada; las 24 alertas son de paquetes previos). `ZonesPage.test.tsx` 6 tests en verde (dibujar y crear con aviso de solape, publicar, operador sin acciones, importar con reemplazo, fila omitida y nombre repetido renombrado, exportar). El mapa real no se prueba en jsdom: lo verifica Kevin en el navegador.
- T8 (parcial): `npm test` 104 archivos, 832 tests en verde y 81 omitidos (los de base); `npm run lint` limpio; `typecheck:api`, `typecheck:root` y `npm run build -w apps/web` correctos. Falta: T4 contra PostGIS y la prueba visual.

- T9: migración `1794900000000-CoverageZoneImports` corrida en local; tests de caso de uso, ruta (DISPATCHER lee la última), migración y pantalla en verde; integración PostGIS 5/5 con `DATABASE_URL` (guarda zonas y registro juntos; una importación fallida no deja ninguno). En Chrome: importar `zonas-con-errores.kml` muestra «Última importación» y el detalle con 4 reemplazadas y 3 omitidas con su motivo. `npm test` 842 en verde, lint, typecheck y build correctos.

## Progreso
T1–T7 listas. Pantalla como en el lienzo (encabezado de página, mapa y lista en tarjetas) con pantalla completa en un modal para ver o dibujar. Pendiente: la prueba visual de Kevin.

Límite conocido: el JSON global de la API acepta 100 kB, así que editar en el mapa una zona importada con miles de vértices (más de ~2 500) respondería 413. No se cambió el límite global sin consultarlo.

- KML: el navegador convierte el KML a GeoJSON (`management/zones/kml.ts`) y la API no cambia. Tests: conversor (hueco, MultiGeometry, línea, texto inválido) y pantalla (KML subido, KMZ explicado): 11 en verde. Con la API local, la vista previa de `Desktop/ERP/zonas-prueba` (`zonas-lima` y `zonas-con-errores`, en .geojson y .kml) da el mismo resultado en ambos formatos: nuevas, solape, MultiPolygon, línea omitida, borde cruzado y nombre repetido.

## Siguiente paso
Kevin prueba `/app/zonas` en el navegador (dibujar, editar vértices, pantalla completa, importar).

## Registro
- 2026-12-06 - Kevin vuelve al diseño del lienzo: título, subtítulo y botones en la página, mapa y lista en tarjetas con padding; el botón de pantalla completa va dentro del mapa. El header de la app queda como en las demás pantallas (se quitó `title` de `AppShell` y el espacio para botones de `App`).
- 2026-12-05 - Kevin pide importar KML también: se convierte en el navegador, como en el lienzo («KML convertido a GeoJSON»). KMZ queda fuera.
- 2026-12-05 - Kevin pide priorizar el mapa: título en el header (`AppShell` acepta `title`), sin cabecera de página y con pantalla completa en un `Dialog` que solo tiene el mapa.
- 2026-12-05 - «Zonas» va en el grupo «Administración» que ya existe, en lugar de crear «Configuración» (hoy solo tendría una pantalla).
- 2026-12-05 - Documento creado. El peso volumétrico queda para después: Kevin lo quiere revisar (objetos grandes y livianos, o chicos y valiosos).
