import {
  type GeoJSONSource,
  Map as MapLibreMap,
  type MapLayerMouseEvent,
  NavigationControl,
  Popup,
  ScaleControl,
  setWorkerUrl,
} from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import { useEffect, useRef, useState } from "react";

import type {
  Boundary,
  Bounds,
  BuildingCollection,
  BuildingProperties,
  DenseAreaDetail,
  LegendItem,
  LocationProperties,
  ScenarioDetail,
} from "../api/client";
import {
  addBuildingLayers,
  buildingDetails,
  legendSummary,
  BUILDINGS_LAYER,
  BUILDINGS_SOURCE,
  categoryColours,
  colourExpression,
} from "../map/buildings";
import {
  addScenarioLayers,
  groupColours,
  locationDetails,
  SCENARIO_LAYER,
  SCENARIO_SOURCE,
} from "../map/scenario";
import {
  addDenseAreaLayers,
  CENTRES_LAYER,
  DENSE_AREAS_SOURCE,
  denseAreaDetails,
  denseAreaFeatures,
  SPREAD_LAYER,
} from "../map/denseAreas";
import { addBoundaryLayers, BASEMAP_STYLE, BOUNDARY_SOURCE } from "../map/style";

interface Props {
  boundary: Boundary | null;
  bounds: Bounds | null;
  buildings: BuildingCollection | null;
  scenario: ScenarioDetail | null;
}

const FIT_PADDING_PX = 40;
const EMPTY = { type: "FeatureCollection", features: [] } as const;

/** Layers of dots with a hover tooltip (the dot's colour and what it means) and a
 * details popup on click. `property` holds the dot's legend value, and `legend` names
 * the legend that explains it (the pins share the scenario's legend).
 *
 * The layers share one tooltip and one details popup. That is enough because the
 * app shows either the buildings or a scenario, never both, and a scenario's two
 * layers change together. Overlapping layers (the pins sit on top of the locations)
 * are listed bottom to top: MapLibre runs the handlers in the order they were added,
 * so where both are under the mouse, the top layer's tooltip and popup come last
 * and stay. */
const POINT_LAYERS = [
  {
    id: BUILDINGS_LAYER,
    property: "category",
    legend: "buildings",
    details: (p: object) => buildingDetails(p as Partial<BuildingProperties>),
  },
  {
    id: SCENARIO_LAYER,
    property: "group",
    legend: "scenario",
    details: (p: object) => locationDetails(p as Partial<LocationProperties>),
  },
  {
    id: CENTRES_LAYER,
    property: "group",
    legend: "scenario",
    details: (p: object) => denseAreaDetails(p as Partial<DenseAreaDetail>),
  },
];

// MapLibre decodes tiles in a web worker loaded from a separate file, which it looks
// for next to its own module. Vite bundles MapLibre elsewhere (in development under
// .vite/deps/), so that lookup fails and no map loads. The `?url` import makes Vite
// serve the worker file in development and copy it into the production build.
setWorkerUrl(workerUrl);

/**
 * The map. MapLibre is imperative, so React only creates it once and then pushes
 * data changes into its sources; the map itself is never re-created.
 */
export function MapView({ boundary, bounds, buildings, scenario }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  // Legend explanations by legend ("buildings", "scenario") and legend value, for the
  // hover text. A ref, not
  // state: the mouse handlers are registered once and read the current value when
  // they run.
  const explanations = useRef<Record<string, Record<string, string>>>({});
  // Closes the hover tooltip and the details popup; set once the map exists.
  const closePopups = useRef(() => {});
  const [ready, setReady] = useState(false); // style loaded, sources exist
  const [drawn, setDrawn] = useState<Boundary | null>(null); // boundary fully rendered
  const [drawnBuildings, setDrawnBuildings] = useState<BuildingCollection | null>(null);
  const [drawnScenario, setDrawnScenario] = useState<ScenarioDetail | null>(null);

  // An effect is code React runs after it has updated the page; the list at its end
  // says when to run it again (here `[]`: never, only once after the first render).
  // The function it returns runs when the component disappears.
  // This one creates the map in the <div> below, which exists only after rendering.
  useEffect(() => {
    if (!container.current) return;
    const map = new MapLibreMap({
      container: container.current,
      style: BASEMAP_STYLE,
      center: [0, 20],
      zoom: 1,
    });
    map.addControl(new NavigationControl(), "top-right");
    map.addControl(new ScaleControl(), "bottom-left");
    map.on("load", () => {
      addBoundaryLayers(map);
      addBuildingLayers(map); // added after the boundary, so drawn on top of it
      addScenarioLayers(map);
      addDenseAreaLayers(map, SCENARIO_LAYER); // circles under the locations
      setReady(true);
    });

    // Hover: a small tooltip that follows the mouse. Click: a popup with details.
    // Popups are MapLibre objects, not React elements, so this code opens and closes
    // them itself.
    const tooltip = new Popup({ closeButton: false, closeOnClick: false, offset: 8 });
    let details: Popup | null = null; // the open details popup, if any
    for (const layer of POINT_LAYERS) {
      map.on("mousemove", layer.id, (e: MapLayerMouseEvent) => {
        map.getCanvas().style.cursor = "pointer";

        // while a details popup is open, show no tooltip (it would cover
        // the details). `details` is `null` when no details popup is open.
        if (details !== null) return;

        const value = String(e.features?.[0]?.properties[layer.property] ?? "");
        tooltip
          .setLngLat(e.lngLat)
          .setText(legendSummary(value, explanations.current[layer.legend]?.[value]))
          .addTo(map);
      });
      map.on("mouseleave", layer.id, () => {
        map.getCanvas().style.cursor = "";
        tooltip.remove();
      });
      map.on("click", layer.id, (e: MapLayerMouseEvent) => {
        const feature = e.features?.[0];
        if (!feature) return;
        tooltip.remove();
        details?.remove(); // one details popup at a time
        details = new Popup({ maxWidth: "320px" })
          .setLngLat(e.lngLat)
          .setDOMContent(layer.details(feature.properties))
          .addTo(map);
        // "close": the user closed it, or `remove()` was called.
        details.on("close", () => {
          details = null;
        });
      });
    }
    closePopups.current = () => {
      tooltip.remove();
      details?.remove();
    };

    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Runs after every render in which `ready`, `boundary` or `bounds` changed: pushes the
  // current area into the existing map.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    map
      .getSource<GeoJSONSource>(BOUNDARY_SOURCE)
      ?.setData(boundary ? { type: "Feature", properties: {}, geometry: boundary } : EMPTY);
    if (bounds) {
      map.fitBounds(
        [
          [bounds.west, bounds.south],
          [bounds.east, bounds.north],
        ],
        { padding: FIT_PADDING_PX, duration: 0 },
      );
    }
    // "idle": everything requested is loaded and rendered. GeoJSON is processed in
    // MapLibre's worker, so this also proves the worker runs.
    const onIdle = () => setDrawn(boundary);
    map.once("idle", onIdle);
    return () => {
      map.off("idle", onIdle);
    };
  }, [ready, boundary, bounds]);

  // Pushes the buildings and their colours into the map. Does not move the map: the
  // view stays where the user left it when only the colouring or sample changes.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    closePopups.current(); // they may describe a building that is no longer shown
    const colours = buildings ? categoryColours(buildings.colour_by, buildings.legend.items) : {};
    explanations.current.buildings = legendExplanations(buildings);
    map.getSource<GeoJSONSource>(BUILDINGS_SOURCE)?.setData(buildings ?? EMPTY);
    map.setPaintProperty(BUILDINGS_LAYER, "circle-color", colourExpression(colours));
    const onIdle = () => setDrawnBuildings(buildings);
    map.once("idle", onIdle);
    return () => {
      map.off("idle", onIdle);
    };
  }, [ready, buildings]);

  // The same for a scenario's locations.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    closePopups.current();
    const colours = scenario ? groupColours(scenario.legend.items) : {};
    explanations.current.scenario = legendExplanations(scenario);
    map.getSource<GeoJSONSource>(SCENARIO_SOURCE)?.setData(scenario ?? EMPTY);
    map
      .getSource<GeoJSONSource>(DENSE_AREAS_SOURCE)
      ?.setData(scenario ? denseAreaFeatures(scenario.dense_areas) : EMPTY);
    // One colour expression for the locations and their dense areas' circles and pins.
    const byGroup = colourExpression(colours, "group");
    map.setPaintProperty(SCENARIO_LAYER, "circle-color", byGroup);
    map.setPaintProperty(SPREAD_LAYER, "line-color", byGroup);
    map.setPaintProperty(CENTRES_LAYER, "circle-color", byGroup);
    const onIdle = () => setDrawnScenario(scenario);
    map.once("idle", onIdle);
    return () => {
      map.off("idle", onIdle);
    };
  }, [ready, scenario]);

  // `data-ready`: the current area is drawn on the map; `data-buildings` and
  // `data-locations`: how many buildings or scenario locations are drawn (empty while
  // they are loading). All are used by browser tests.
  return (
    <div
      ref={container}
      className="map"
      data-testid="map"
      data-ready={boundary !== null && drawn === boundary ? "true" : "false"}
      data-buildings={
        buildings !== null && drawnBuildings === buildings ? buildings.features.length : ""
      }
      data-locations={
        scenario !== null && drawnScenario === scenario ? scenario.features.length : ""
      }
    />
  );
}

/** Each legend value's explanation, e.g. {"area1": "dense area 1: ..."}. */
function legendExplanations(data: { legend: { items: LegendItem[] } } | null) {
  return Object.fromEntries((data?.legend.items ?? []).map((i) => [i.value, i.description]));
}
