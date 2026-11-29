/** What the map shows: an area's buildings or one of its scenarios. */
export type View = "buildings" | "scenario";

interface Props {
  view: View;
  onChange: (view: View) => void;
  /** Without imputed buildings there is nothing to show in the buildings view. */
  hasBuildings: boolean;
}

/**
 * Radio buttons, one per view; a fieldset groups them under one name for screen
 * readers. Radio buttons rather than a toggle: a toggle means "on or off" (and is
 * announced so), but here both choices are things to show, each with its own label.
 * Radio buttons also grow with the views later milestones add (clusters, weekdays,
 * routes; see docs/UI_PLAN.md); with many views, tabs would fit better.
 */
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
