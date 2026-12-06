/**
 * KML a GeoJSON en el navegador, para importar zonas exportadas de Google My Maps (RN-ZON-02).
 * Cada Placemark pasa a un Feature con su `name`. Los polígonos (sueltos o dentro de un
 * MultiGeometry) van tal cual; los puntos y líneas también, para que la revisión de la API los
 * muestre como omitidos con su motivo en lugar de perderlos en silencio.
 */
export class KmlReadError extends Error {}

type Ring = number[][];

export function isKml(fileName: string, text: string): boolean {
  return fileName.toLowerCase().endsWith('.kml') || text.trimStart().startsWith('<');
}

export function kmlToGeoJson(text: string): string {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length > 0 || doc.documentElement.localName !== 'kml') {
    throw new KmlReadError('NOT_KML');
  }
  const features = descendants(doc.documentElement, 'Placemark').map((placemark) => ({
    type: 'Feature',
    properties: { name: childText(placemark, 'name') },
    geometry: toGeometry(placemark),
  }));
  return JSON.stringify({ type: 'FeatureCollection', features });
}

function toGeometry(placemark: Element): unknown {
  const polygons = descendants(placemark, 'Polygon').map(toPolygonRings);
  if (polygons.length === 1) return { type: 'Polygon', coordinates: polygons[0] };
  if (polygons.length > 1) return { type: 'MultiPolygon', coordinates: polygons };
  const line = descendants(placemark, 'LineString')[0];
  if (line !== undefined) return { type: 'LineString', coordinates: coordinates(line) };
  const point = descendants(placemark, 'Point')[0];
  if (point !== undefined) return { type: 'Point', coordinates: coordinates(point)[0] ?? [] };
  return null;
}

function toPolygonRings(polygon: Element): Ring[] {
  const ring = (boundary: Element) => coordinates(descendants(boundary, 'LinearRing')[0] ?? boundary);
  const outer = children(polygon, 'outerBoundaryIs').map(ring);
  const inner = children(polygon, 'innerBoundaryIs').map(ring);
  return [...outer, ...inner];
}

/** «lng,lat[,alt]» separados por espacios; la altura se descarta en la API. */
function coordinates(element: Element): Ring {
  const text = descendants(element, 'coordinates')[0]?.textContent ?? '';
  return text.trim().split(/\s+/).filter((tuple) => tuple !== '').map((tuple) => tuple.split(',').map(Number));
}

function descendants(element: Element, name: string): Element[] {
  return [...element.getElementsByTagName('*')].filter((node) => node.localName === name);
}

function children(element: Element, name: string): Element[] {
  return [...element.children].filter((node) => node.localName === name);
}

function childText(element: Element, name: string): string | null {
  const text = children(element, name)[0]?.textContent?.trim() ?? '';
  return text === '' ? null : text;
}
