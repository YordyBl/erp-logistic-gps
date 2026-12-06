import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { useEffect, useMemo, useRef } from 'react';
import type { GeoJSONStoreFeatures, TerraDraw } from 'terra-draw';

import type { CoverageZone, LngLat, ZoneGeometry } from '../../api/client.js';
import { OPENFREEMAP_STYLE } from '../../lib/mapStyle.js';
import { currentShape } from './zones.js';

const SOURCE = 'coverage-zones';
const LIMA: LngLat = [-77.04, -12.05];

/** `draw` empieza un polígono nuevo; `edit` abre los vértices de la zona elegida. */
export type ZoneMapMode = 'view' | 'draw' | 'edit';

/**
 * Mapa de zonas. MapLibre pinta las zonas guardadas y terra-draw dibuja o edita la forma en curso.
 * La forma dibujada o editada sube con `onShapeChange` en cada cambio, ya como MultiPolygon, y
 * vuelve en `workingShape`: si el mapa se monta de nuevo (al abrir o cerrar la pantalla completa),
 * retoma esa forma en vez de empezar de cero.
 */
export function ZoneMap({ zones, selectedId, mode, workingShape, onSelect, onShapeChange, onUnavailable }: {
  readonly zones: readonly CoverageZone[];
  readonly selectedId: string | null;
  readonly mode: ZoneMapMode;
  readonly workingShape: ZoneGeometry | null;
  readonly onSelect: (zoneId: string) => void;
  readonly onShapeChange: (shape: ZoneGeometry | null) => void;
  readonly onUnavailable: () => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const drawRef = useRef<TerraDraw | null>(null);
  const callbacks = useRef({ onSelect, onShapeChange, onUnavailable });
  callbacks.current = { onSelect, onShapeChange, onUnavailable };
  const modeRef = useRef(mode);
  modeRef.current = mode;

  // La zona en edición la pinta terra-draw, así que sale de la capa de zonas mientras tanto.
  const hiddenId = mode === 'edit' ? selectedId : null;
  const data = useMemo(() => toFeatures(zones, selectedId, hiddenId), [zones, selectedId, hiddenId]);
  const dataRef = useRef(data);
  dataRef.current = data;
  const editing = mode === 'edit' && selectedId !== null ? zones.find((zone) => zone.id === selectedId) ?? null : null;
  const editShape = editing === null ? null : currentShape(editing);
  // Lo que terra-draw debe mostrar al entrar en un modo: la forma en curso o la de la zona editada.
  const startShape = mode === 'view' ? null : workingShape ?? editShape;
  const editShapeRef = useRef(startShape);
  editShapeRef.current = startShape;
  const ready = useRef(false);

  useEffect(() => {
    if (container.current === null) return;
    let disposed = false;
    let map: MapLibreMap | undefined;
    void Promise.all([
      import('maplibre-gl'),
      import('maplibre-gl/dist/maplibre-gl.css'),
      import('terra-draw'),
      import('terra-draw-maplibre-gl-adapter'),
    ]).then(([maplibre, , terra, adapter]) => {
      if (disposed || container.current === null) return;
      maplibre.setWorkerUrl(maplibreWorkerUrl);
      map = new maplibre.Map({
        container: container.current, style: OPENFREEMAP_STYLE, center: [...LIMA], zoom: 10,
        attributionControl: { compact: true },
      });
      mapRef.current = map;
      map.addControl(new maplibre.NavigationControl({ showCompass: false }), 'top-right');
      map.on('error', () => callbacks.current.onUnavailable());
      map.on('load', () => {
        const current = map;
        if (current === undefined || disposed) return;
        current.addSource(SOURCE, { type: 'geojson', data: dataRef.current });
        current.addLayer({
          id: 'zones-fill', type: 'fill', source: SOURCE,
          paint: { 'fill-color': ['get', 'color'], 'fill-opacity': ['case', ['get', 'selected'], 0.36, 0.2] },
        });
        current.addLayer({
          id: 'zones-line', type: 'line', source: SOURCE, filter: ['!=', ['get', 'status'], 'DRAFT'],
          paint: { 'line-color': ['get', 'color'], 'line-width': ['case', ['get', 'selected'], 3, 1.5] },
        });
        current.addLayer({
          id: 'zones-draft-line', type: 'line', source: SOURCE, filter: ['==', ['get', 'status'], 'DRAFT'],
          paint: { 'line-color': ['get', 'color'], 'line-width': ['case', ['get', 'selected'], 3, 1.5], 'line-dasharray': [3, 2] },
        });
        current.addLayer({
          id: 'zones-label', type: 'symbol', source: SOURCE,
          layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Bold'], 'text-size': 13 },
          paint: { 'text-color': '#16201a', 'text-halo-color': '#ffffff', 'text-halo-width': 1.5 },
        });
        current.on('click', 'zones-fill', (event) => {
          const id = event.features?.[0]?.properties?.id;
          if (modeRef.current === 'view' && typeof id === 'string') callbacks.current.onSelect(id);
        });
        current.on('mouseenter', 'zones-fill', () => { if (modeRef.current === 'view') current.getCanvas().style.cursor = 'pointer'; });
        current.on('mouseleave', 'zones-fill', () => { current.getCanvas().style.cursor = ''; });

        const draw = new terra.TerraDraw({
          adapter: new adapter.TerraDrawMapLibreGLAdapter({ map: current }),
          modes: [
            new terra.TerraDrawPolygonMode(),
            new terra.TerraDrawSelectMode({
              flags: {
                polygon: {
                  feature: { draggable: false, coordinates: { midpoints: true, draggable: true, deletable: true } },
                },
              },
            }),
          ],
        });
        draw.start();
        draw.on('finish', (id, context) => {
          if (context.mode !== 'polygon') return;
          // Recién cerrado, el polígono pasa a edición para corregir vértices antes de guardar.
          draw.setMode('select');
          draw.selectFeature(id);
          callbacks.current.onShapeChange(toShape(draw.getSnapshot()));
        });
        draw.on('change', () => {
          if (modeRef.current !== 'view' && draw.getMode() === 'select') {
            callbacks.current.onShapeChange(toShape(draw.getSnapshot()));
          }
        });
        drawRef.current = draw;
        ready.current = true;
        fitTo(current, dataRef.current);
        applyMode(draw, modeRef.current, editShapeRef.current);
      });
    }).catch(() => callbacks.current.onUnavailable());

    return () => {
      disposed = true;
      ready.current = false;
      drawRef.current?.stop();
      drawRef.current = null;
      map?.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!ready.current || mapRef.current === null) return;
    (mapRef.current.getSource(SOURCE) as GeoJSONSource | undefined)?.setData(data);
  }, [data]);

  const editKey = mode === 'edit' ? selectedId : null;
  useEffect(() => {
    if (!ready.current || drawRef.current === null) return;
    applyMode(drawRef.current, mode, editShapeRef.current);
    if (mode === 'edit' && editShapeRef.current !== null && mapRef.current !== null) {
      fitTo(mapRef.current, { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: toGeoJson(editShapeRef.current) }] });
    }
  }, [mode, editKey]);

  return (
    <div
      ref={container}
      className="size-full"
      role="application"
      aria-label={mode === 'draw'
        ? 'Mapa para dibujar una zona: haz clic en cada vértice y vuelve al primero para cerrarla'
        : 'Mapa de las zonas de cobertura'}
    />
  );
}

function applyMode(draw: TerraDraw, mode: ZoneMapMode, shape: ZoneGeometry | null): void {
  draw.clear();
  if (mode === 'draw' && shape === null) {
    draw.setMode('polygon');
    return;
  }
  if (mode !== 'view' && shape !== null) {
    const ids = shape.coordinates.map(() => crypto.randomUUID());
    draw.addFeatures(shape.coordinates.map((rings, position) => ({
      id: ids[position],
      type: 'Feature',
      properties: { mode: 'polygon' },
      geometry: { type: 'Polygon', coordinates: rings.map((ring) => ring.map(([lng, lat]) => [lng, lat])) },
    })));
    draw.setMode('select');
    const first = ids[0];
    if (first !== undefined) draw.selectFeature(first);
    return;
  }
  draw.setMode('static');
}

/** Los polígonos cerrados de terra-draw como un MultiPolygon, o null si aún no hay ninguno. */
function toShape(features: readonly GeoJSONStoreFeatures[]): ZoneGeometry | null {
  const polygons = features.flatMap((feature) =>
    feature.geometry.type === 'Polygon' && feature.properties.mode === 'polygon'
      ? [(feature.geometry.coordinates as number[][][]).map((ring) => ring.map(([lng, lat]) => [lng ?? 0, lat ?? 0] as const))]
      : []);
  return polygons.length === 0 ? null : { type: 'MultiPolygon', coordinates: polygons };
}

function toGeoJson(shape: ZoneGeometry): GeoJSON.MultiPolygon {
  return { type: 'MultiPolygon', coordinates: shape.coordinates.map((rings) => rings.map((ring) => ring.map(([lng, lat]) => [lng, lat]))) };
}

function toFeatures(zones: readonly CoverageZone[], selectedId: string | null, hiddenId: string | null): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: zones.flatMap((zone) => {
      const shape = currentShape(zone);
      if (shape === null || zone.id === hiddenId) return [];
      return [{
        type: 'Feature' as const,
        properties: { id: zone.id, name: zone.name, color: zone.color, status: zone.status, selected: zone.id === selectedId },
        geometry: toGeoJson(shape),
      }];
    }),
  };
}

function fitTo(map: MapLibreMap, data: GeoJSON.FeatureCollection): void {
  const points = data.features.flatMap((feature) =>
    feature.geometry.type === 'MultiPolygon' ? feature.geometry.coordinates.flat(2) : []);
  if (points.length === 0) return;
  const longitudes = points.map((point) => point[0] ?? LIMA[0]);
  const latitudes = points.map((point) => point[1] ?? LIMA[1]);
  map.fitBounds(
    [[Math.min(...longitudes), Math.min(...latitudes)], [Math.max(...longitudes), Math.max(...latitudes)]],
    { padding: 48, maxZoom: 14, animate: false },
  );
}
