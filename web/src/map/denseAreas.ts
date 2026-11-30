/**
 * A scenario's dense areas on the map: a pin at each centre and two circles showing
 * how far the area spreads (1 and 2 times its typical spread, σ). The generator picks
 * existing buildings, weighted by a bell curve of their distance from the centre, so
 * how many lie inside each circle depends on where the buildings stand: the circles
 * are a guide, not a border.
 */
import type { Map as MapLibreMap } from "maplibre-gl";

import type { DenseAreaDetail } from "../api/client";
import { detailsList } from "./buildings";

export const DENSE_AREAS_SOURCE = "dense-areas";
export const SPREAD_LAYER = "dense-area-spread";
export const CENTRES_LAYER = "dense-area-centres";

/** Metres in one degree of latitude (and of longitude at the equator). */
export const METRES_PER_DEGREE = 111_320;
/** Points per circle: enough for a smooth outline at any zoom. */
const CIRCLE_POINTS = 64;
/** The circles' radii in typical spreads (σ). */
const SPREAD_MULTIPLES = [1, 2];
const PIN_OUTLINE = "#1d2430";

type Position = [number, number]; // [longitude, latitude]
/** The GeoJSON this module draws: circles (polygons) and pins (points). */
interface DenseAreaFeature {
  type: "Feature";
  geometry:
    { type: "Polygon"; coordinates: Position[][] } | { type: "Point"; coordinates: Position };
  properties: Record<string, string | number>;
}

/**
 * A circle on the map as a closed ring of [longitude, latitude] points, `points`
 * points evenly spaced around the centre (`lon`, `lat`, in degrees), each `radiusM`
 * metres from it.
 *
 * MapLibre's own circles have a radius in pixels, so they keep their size when
 * zooming; a spread in metres must grow and shrink with the map, hence a polygon.
 *
 * The metres-to-degrees step treats the surface near the centre as flat, which is
 * accurate for circles of a few kilometres at the latitudes of cities. It does not
 * handle the poles (where cos(lat) nears 0) or circles crossing the 180° meridian.
 */
export function circleRing(
  lon: number,
  lat: number,
  radiusM: number,
  points = CIRCLE_POINTS,
): Position[] {
  const ring: Position[] = [];
  // add `points` points evenly spaced around the center, then close the ring.
  for (let i = 0; i < points; i++) {
    // Point number i lies at the angle i × (2π / points) around the centre;
    const angle = i * ((2 * Math.PI) / points);
    // Its offset from the centre in metres is radiusM × cos(angle)
    // to the east and radiusM × sin(angle) to the north.
    const offsetNorth = radiusM * Math.sin(angle);
    const offsetEast = radiusM * Math.cos(angle);
    // Metres to degrees: north / METRES_PER_DEGREE degrees of latitude;
    // east / (METRES_PER_DEGREE × cos(lat)) degrees of longitude, because the
    // lines of longitude get closer towards the poles. `lat` is in degrees, so
    // convert it to radians for `Math.cos`: lat × π / 180.
    const degreesNorth = offsetNorth / METRES_PER_DEGREE;
    const degreesEast = offsetEast / (METRES_PER_DEGREE * Math.cos((lat * Math.PI) / 180));
    // Each point is [lon + east degrees, lat + north degrees]: longitude first.
    ring.push([lon + degreesEast, lat + degreesNorth]);
  }

  // GeoJSON wants a closed ring: the last point is the same as the first.
  const firstPoint = ring[0];
  if (firstPoint) ring.push(firstPoint);

  return ring;
}

/** Circles and pins of every dense area, each in its group's colour. */
export function denseAreaFeatures(
  denseAreas: DenseAreaDetail[],
  colours: Record<string, string>,
): { type: "FeatureCollection"; features: DenseAreaFeature[] } {
  const features: DenseAreaFeature[] = [];
  for (const d of denseAreas) {
    const colour = colours[d.group] ?? PIN_OUTLINE;
    for (const multiple of SPREAD_MULTIPLES) {
      features.push({
        type: "Feature",
        geometry: {
          type: "Polygon",
          coordinates: [circleRing(d.lon, d.lat, multiple * d.sigma_m)],
        },
        properties: { kind: "spread", group: d.group, colour, multiple },
      });
    }
    features.push({
      type: "Feature",
      geometry: { type: "Point", coordinates: [d.lon, d.lat] },
      // `kind` and `colour` last, so no API field of the same name can replace them.
      properties: { ...d, kind: "centre", colour },
    });
  }
  return { type: "FeatureCollection", features };
}

/** Circles go under the locations (`below`), so the dots stay easy to hover and
 * click; the pins go on top, so every centre stays visible. */
export function addDenseAreaLayers(map: MapLibreMap, below: string): void {
  map.addSource(DENSE_AREAS_SOURCE, {
    type: "geojson",
    data: { type: "FeatureCollection", features: [] },
  });
  map.addLayer(
    {
      id: SPREAD_LAYER,
      type: "line",
      source: DENSE_AREAS_SOURCE,
      filter: ["==", ["get", "kind"], "spread"],
      paint: {
        "line-color": ["get", "colour"],
        // The inner circle (typical spread) stronger than the outer one.
        "line-width": ["match", ["get", "multiple"], 1, 2, 1],
        "line-opacity": ["match", ["get", "multiple"], 1, 0.9, 0.5],
      },
    },
    below,
  );
  map.addLayer({
    id: CENTRES_LAYER,
    type: "circle",
    source: DENSE_AREAS_SOURCE,
    filter: ["==", ["get", "kind"], "centre"],
    paint: {
      "circle-radius": 7,
      "circle-color": ["get", "colour"],
      "circle-stroke-color": PIN_OUTLINE,
      "circle-stroke-width": 2,
    },
  });
}

/** Click popup of a pin: the dense area's centre, share and spread. */
export function denseAreaDetails(p: Partial<DenseAreaDetail>): HTMLElement {
  const metres = (m: number | undefined) =>
    m === undefined ? null : `${Math.round(m).toLocaleString("en")} m`;
  return detailsList([
    ["Dense area", p.group],
    // The generator's target; the legend shows how many locations the area really got.
    [
      "Planned share",
      p.weight === undefined ? null : `${Math.round(p.weight * 100)}% of locations`,
    ],
    ["Typical spread", metres(p.sigma_m)],
    ["Outer circle", metres(p.sigma_m === undefined ? undefined : 2 * p.sigma_m)],
  ]);
}
