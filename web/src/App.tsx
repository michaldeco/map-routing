import { useState } from "react";

import {
  apiPaths,
  type AreaDetail,
  type AreaSummary,
  type BuildingCollection,
  DEFAULT_BUILDING_OPTIONS,
  type ScenarioDetail,
  type ScenarioSummary,
} from "./api/client";
import { useResource } from "./api/useResource";
import { AreaPanel } from "./components/AreaPanel";
import { BuildingControls } from "./components/BuildingControls";
import { Legend } from "./components/Legend";
import { MapView } from "./components/MapView";
import { ScenarioPanel } from "./components/ScenarioPanel";
import { type View, ViewSwitch } from "./components/ViewSwitch";
import { categoryColours } from "./map/buildings";
import { groupColours } from "./map/scenario";

/**
 * The whole page: control panel on the left, map on the right.
 *
 * A React component is a function that returns what to show, written as JSX (the
 * HTML-like syntax below; the build turns it into plain function calls). React calls
 * it again whenever its state changes and updates only the parts of the page that
 * differ. `{condition && <p>...</p>}` shows the paragraph only when the condition holds.
 *
 * The building options are state here, not in the controls, because two parts depend
 * on them: the controls show them and the request URL is built from them. Every
 * change gives a new URL, which `useResource` then loads.
 *
 * The map shows either the area's buildings or one of its scenarios (`view`); only
 * the shown view's data is loaded.
 */
export function App() {
  const areas = useResource<AreaSummary[]>(apiPaths.areas);
  const [chosen, setChosen] = useState<string | null>(null);
  const [chosenView, setChosenView] = useState<View>("buildings");
  const [options, setOptions] = useState(DEFAULT_BUILDING_OPTIONS);
  const [chosenScenario, setChosenScenario] = useState<string | null>(null);
  const slug = chosen ?? areas.data?.[0]?.slug ?? null;
  // From the list, not the area's details, so buildings load in parallel with them.
  const hasBuildings = areas.data?.find((a) => a.slug === slug)?.has_buildings ?? false;
  // An area without buildings can only show a scenario. `chosenView` keeps the user's
  // own choice, so back in an area with buildings, the view they chose returns.
  const view: View = hasBuildings ? chosenView : "scenario";
  const area = useResource<AreaDetail>(slug ? apiPaths.area(slug) : null);
  const buildings = useResource<BuildingCollection>(
    slug && view === "buildings" ? apiPaths.buildings(slug, options) : null,
  );
  const scenarios = useResource<ScenarioSummary[]>(
    slug && view === "scenario" ? apiPaths.scenarios(slug) : null,
  );
  // The chosen scenario if it belongs to this area, otherwise the area's first one.
  const scenarioName =
    scenarios.data?.find((s) => s.name === chosenScenario)?.name ??
    scenarios.data?.[0]?.name ??
    null;
  const scenario = useResource<ScenarioDetail>(
    scenarioName ? apiPaths.scenario(scenarioName) : null,
  );

  // While new buildings load (another colouring or sample), keep showing the last
  // ones of the same area instead of an empty map: with all buildings, a request takes
  // seconds. Never another area's buildings, and nothing old after a failed request.
  const [last, setLast] = useState<{ slug: string; data: BuildingCollection } | null>(null);
  if (slug && buildings.data && buildings.data !== last?.data) {
    // Updating state while rendering is React's way to remember a value from an
    // earlier render; React re-renders at once, before anything is shown.
    setLast({ slug, data: buildings.data });
  }
  const shown = buildings.data ?? (buildings.loading && last?.slug === slug ? last.data : null);

  // The same for scenarios: while another scenario of this area loads, keep the last
  // one (a scenario knows its area, so no slug needs remembering).
  const [lastScenario, setLastScenario] = useState<ScenarioDetail | null>(null);
  if (scenario.data && scenario.data !== lastScenario) {
    setLastScenario(scenario.data);
  }
  const shownScenario =
    scenario.data ??
    (scenario.loading && lastScenario?.summary.area_slug === slug ? lastScenario : null);

  const buildingsSection = (
    <>
      <h2>Buildings</h2>
      <BuildingControls options={options} onChange={setOptions} sampled={shown?.sampled ?? true} />
      {buildings.loading && <p>Loading buildings…</p>}
      {buildings.error && <p role="alert">Cannot load buildings: {buildings.error}</p>}
      {shown && (
        <Legend
          legend={shown.legend}
          colours={categoryColours(shown.colour_by, shown.legend.items)}
        />
      )}
    </>
  );
  const scenarioSection = (
    <>
      <h2>Scenario</h2>
      {scenarios.loading && <p>Loading scenarios…</p>}
      {scenarios.error && <p role="alert">Cannot load scenarios: {scenarios.error}</p>}
      {scenarios.data && (
        <ScenarioPanel
          scenarios={scenarios.data}
          selected={scenarioName}
          onSelect={setChosenScenario}
        />
      )}
      {scenario.loading && <p>Loading the scenario…</p>}
      {scenario.error && <p role="alert">Cannot load the scenario: {scenario.error}</p>}
      {shownScenario && (
        <Legend legend={shownScenario.legend} colours={groupColours(shownScenario.legend.items)} />
      )}
    </>
  );

  return (
    <div className="app">
      <aside className="panel">
        <h1>map-routing</h1>
        {areas.loading && <p>Loading areas…</p>}
        {areas.error && <p role="alert">Cannot load areas: {areas.error}</p>}
        {areas.data && (
          <AreaPanel areas={areas.data} selected={slug} onSelect={setChosen} area={area.data} />
        )}
        {area.error && <p role="alert">Cannot load the area: {area.error}</p>}
        {areas.data && (
          <ViewSwitch view={view} onChange={setChosenView} hasBuildings={hasBuildings} />
        )}
        {view === "buildings" && buildingsSection}
        {view === "scenario" && scenarioSection}
      </aside>
      <main className="map-container">
        <MapView
          boundary={area.data?.boundary ?? null}
          bounds={area.data?.bounds ?? null}
          buildings={shown}
          scenario={shownScenario}
        />
      </main>
    </div>
  );
}
