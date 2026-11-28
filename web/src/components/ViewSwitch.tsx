/** What the map shows: an area's buildings or one of its scenarios. */
export type View = "buildings" | "scenario";

interface Props {
  view: View;
  onChange: (view: View) => void;
  /** Without imputed buildings there is nothing to show in the buildings view. */
  hasBuildings: boolean;
}

/** Two radio buttons; a fieldset groups them under one name for screen readers. */
export function ViewSwitch({ view, onChange, hasBuildings }: Props) {
  return (
    <fieldset className="view-switch">
      <legend>Show</legend>
      <label>
        <input
          type="radio"
          name="view"
          checked={view === "buildings"}
          disabled={!hasBuildings}
          onChange={() => onChange("buildings")}
        />
        Buildings
      </label>
      <label>
        <input
          type="radio"
          name="view"
          checked={view === "scenario"}
          onChange={() => onChange("scenario")}
        />
        Scenario
      </label>
    </fieldset>
  );
}
