# Coverage zones

Courier-defined delivery zones (entrega 2, rules RN-ZON-01…09). Each zone is a
polygon set with a name, a colour and a priority. A later phase uses them to
give each order its zone and its freight.

## Model

- `coverage_zones` (migration `1794800000000-CoverageZones`) stores two
  PostGIS `MultiPolygon` shapes in WGS84: `geometry` is the published shape that
  orders are matched against, and `pending_geometry` is an edit that has not
  been published yet.
- Status: `DRAFT → ACTIVE ⇄ PAUSED`. A draft has only a pending shape. Publishing
  applies the pending shape. Pausing stops matching new orders.
- Names are unique per organization, case-insensitive (`uq_coverage_zones_organization_name`).
- Priority 1–999: where zones overlap, the lowest number wins (RN-ZON-06).
- `coverage_zone_imports` (migration `1794900000000-CoverageZoneImports`) keeps each confirmed import: the file name, its format (GeoJSON, or KML converted in the browser) and, in `lines`, what happened to each feature (created, replaced or omitted with its reason). It is written in the same transaction as the zones; the zones screen shows the latest one.

## Rules and where they live

| Rule | Where |
|---|---|
| GeoJSON `Polygon`/`MultiPolygon`, closed rings, ≥3 distinct vertices, WGS84, altitude dropped | `domain/ZoneGeometry.ts` |
| `FeatureCollection` or `Feature`, ≤200 polygons, lines/points listed as skipped, «Zona N» for unnamed | `domain/ZoneFile.ts` |
| Self-intersection (`ST_IsValid`), area and overlaps | `infrastructure/CoverageZonePostgisRepository.ts` (`PostgisZoneShapeInspector`) |
| Point in zone with priority (`ST_Covers`) | `CoverageZonePostgisRepository.locate` |
| Status flow and pending shape | `domain/CoverageZone.ts` |
| Import: preview without saving, then all-or-nothing with replace / rename / leave out | `application/use-cases/ImportCoverageZones.ts` |

## HTTP

`/api/v1/coverage-zones`. ADMIN and DISPATCHER can read zones. Only ADMIN can
write them (see `docs/api/openapi.yaml`). Import files are sent as
`application/geo+json`, up to 5 MB.

## Tests

- `tests/coverage-zones.test.ts`: domain and use cases with the in-memory adapters.
- `infrastructure/CoverageZonePostgisRepository.integration.test.ts`: PostGIS
  queries. Needs `DATABASE_URL` pointing at a migrated database (the
  `postgis/postgis` image).
