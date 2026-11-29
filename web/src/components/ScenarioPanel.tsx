import type { ScenarioSummary } from "../api/client";

interface Props {
  scenarios: ScenarioSummary[];
  selected: string | null;
  onSelect: (name: string) => void;
}

/** Scenario choice (the chosen area's scenarios) and how the chosen one was made.
 * Scenarios are created outside the web app (`map-routing scenario generate`, later a
 * CSV import); the API is read-only, and creating or editing them in the browser is
 * listed under "Later, only if needed" in docs/PLAN.md. */
export function ScenarioPanel({ scenarios, selected, onSelect }: Props) {
  if (scenarios.length === 0) {
    return (
      <p>
        No scenarios for this area yet. Create one with <code>map-routing scenario generate</code>.
      </p>
    );
  }
  const scenario = scenarios.find((s) => s.name === selected);
  return (
    <section>
      <label className="field">
        <span>Scenario</span>
        <select value={selected ?? ""} onChange={(e) => onSelect(e.target.value)}>
          {scenarios.map((s) => (
            <option key={s.name} value={s.name}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
      {scenario && (
        <dl className="facts">
          <dt>Locations</dt>
          <dd>
            {scenario.locations.toLocaleString("en")} (
            {scenario.visits_per_week.toLocaleString("en")} visits per week)
          </dd>
          <dt>Made by</dt>
          <dd>
            {scenario.source === "synthetic"
              ? `generator: ${scenario.layout} layout, ${scenario.load} load, seed ${scenario.seed}`
              : scenario.source}
          </dd>
          <dt>Created</dt>
          <dd>{scenario.created.slice(0, 10)}</dd>
        </dl>
      )}
    </section>
  );
}
