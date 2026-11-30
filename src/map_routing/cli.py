"""Command-line interface: `map-routing area|buildings|scenario ...`."""

from pathlib import Path
from typing import TYPE_CHECKING, Annotated, get_args

import typer

from map_routing.settings import load_settings

if TYPE_CHECKING:  # for type hints only: uvicorn is imported when a server starts
    import uvicorn

app = typer.Typer(
    no_args_is_help=True,
    pretty_exceptions_enable=False,
    help="Visit scheduling and routing on OpenStreetMap data.",
)
area_app = typer.Typer(no_args_is_help=True, help="Define areas and fetch their map data.")
buildings_app = typer.Typer(no_args_is_help=True, help="Extract and impute buildings.")
scenario_app = typer.Typer(no_args_is_help=True, help="Generate and validate scenarios.")
app.add_typer(area_app, name="area")
app.add_typer(buildings_app, name="buildings")
app.add_typer(scenario_app, name="scenario")


@area_app.command("define")
def area_define(
    slug: Annotated[str, typer.Argument(help="Short name, e.g. thessaloniki")],
    bbox: Annotated[str | None, typer.Option(help="W,S,E,N in degrees")] = None,
    polygon: Annotated[Path | None, typer.Option(help="GeoJSON file with the boundary")] = None,
    place: Annotated[str | None, typer.Option(help="Place name, resolved with Nominatim")] = None,
    name: Annotated[str | None, typer.Option(help="Display name (default: slug)")] = None,
) -> None:
    """Define an area by a bounding box, a polygon file or a place name."""
    from map_routing.area.model import AreaDefinition, make_area, parse_bbox, read_polygon_file

    given = [x for x in (bbox, polygon, place) if x is not None]
    if len(given) != 1:
        raise typer.BadParameter("give exactly one of --bbox, --polygon, --place")
    settings = load_settings()
    if bbox is not None:
        geometry, definition = parse_bbox(bbox), AreaDefinition(kind="bbox", value=bbox)
    elif polygon is not None:
        geometry = read_polygon_file(polygon)
        definition = AreaDefinition(kind="polygon", value=polygon.name)
    else:
        from map_routing.providers.geocoding import NominatimGeocoder

        geocoder = NominatimGeocoder(settings.cache_dir / "nominatim", settings.user_agent)
        found = geocoder.geocode(place)
        if found.geometry.geom_type not in ("Polygon", "MultiPolygon"):
            raise typer.BadParameter(f"{place!r} has no boundary polygon; use --bbox instead")
        geometry = found.geometry
        definition = AreaDefinition(kind="place", value=place, source=found.source)
        name = name or found.name
    area = make_area(slug, name or slug, definition, geometry)
    path = area.save(settings.area_dir(slug))
    typer.echo(f"Saved {path}")


@area_app.command("fetch")
def area_fetch(
    slug: str,
    refresh: Annotated[bool, typer.Option(help="Download the extract again")] = False,
) -> None:
    """Download the smallest Geofabrik extract covering the area and cut the area out."""
    from map_routing.area.extracts import fetch_area
    from map_routing.area.model import Area

    settings = load_settings()
    area_dir = settings.area_dir(slug)
    area = Area.load(area_dir)
    target = fetch_area(
        area, area_dir, settings.cache_dir / "geofabrik", settings.user_agent, refresh=refresh
    )
    typer.echo(f"Extract {area.source_extract.id} (data {area.data_date}) -> {target}")


@buildings_app.command("extract")
def buildings_extract(slug: str) -> None:
    """Extract every building (raw tags) and context layers from the area's map data."""
    import geopandas as gpd

    from map_routing.area.model import Area
    from map_routing.buildings.extract import extract_buildings

    settings = load_settings()
    area_dir = settings.area_dir(slug)
    buildings_path, context_path = extract_buildings(Area.load(area_dir), area_dir)
    buildings = gpd.read_parquet(buildings_path)
    context = gpd.read_parquet(context_path)
    typer.echo(f"{len(buildings):,} buildings -> {buildings_path}")
    for kind, n in context["kind"].value_counts().items():
        typer.echo(f"{n:,} {kind} -> {context_path}")


@buildings_app.command("impute")
def buildings_impute(
    slug: str,
    config: Annotated[Path | None, typer.Option(help="Imputation config (JSON)")] = None,
) -> None:
    """Fill missing values with explicit rules; write buildings.parquet and quality.json."""
    from map_routing.buildings.impute import load_config, run

    area_dir = load_settings().area_dir(slug)
    if config is not None and not config.exists():
        raise typer.BadParameter(f"{config} not found", param_hint="--config")
    out, q = run(area_dir, load_config(area_dir, config))
    typer.echo(f"{q['buildings']:,} buildings, {q['residential']:,} residential -> {out}")
    notes = q["notes"]
    typer.echo(
        f"Residential land use covers {notes['landuse_coverage']:.0%} of buildings; "
        f"used: {notes['landuse_used']}"
    )
    for title in (
        "residential_by_reason",
        "excluded_by_reason",
        "floors_source (residential)",
        "address_source (residential)",
    ):
        typer.echo(f"\n{title}:")
        items = [(k, n) for k, n in q[title].items() if k not in ("None", "nan", "<NA>")]
        for key, n in items[:10]:
            typer.echo(f"  {n:>8,}  {key}")
        if len(items) > 10:
            rest = sum(n for _, n in items[10:])
            typer.echo(f"  {rest:>8,}  ({len(items) - 10} other reasons, see quality.json)")


@scenario_app.command("validate")
def scenario_validate(path: Path) -> None:
    """Check a scenario folder against the format (and its area boundary, if defined)."""
    from pydantic import ValidationError

    from map_routing.area.model import Area
    from map_routing.scenario.io import read_scenario
    from map_routing.scenario.schema import outside

    try:
        scenario = read_scenario(path)
    except ValidationError as exc:
        typer.echo(f"Invalid scenario:\n{exc}", err=True)
        raise typer.Exit(1) from exc
    area_dir = load_settings().area_dir(scenario.meta.area_slug)
    if (area_dir / "area.json").exists():
        bad = outside(scenario, Area.load(area_dir).geometry)
        if bad:
            typer.echo(f"{len(bad)} location(s) outside the area, e.g. {bad[:5]}", err=True)
            raise typer.Exit(1)
    else:
        typer.echo(f"Area {scenario.meta.area_slug!r} not defined here; boundary not checked")
    typer.echo(
        f"OK: {len(scenario.locations):,} locations, "
        f"{scenario.visits_per_week:,} visits per week"
    )


@scenario_app.command("generate")
def scenario_generate(
    slug: str,
    size: Annotated[str, typer.Option(help="small (100), medium (300) or full (1,000)")] = "small",
    seed: Annotated[int, typer.Option(help="Random seed; same seed gives nested sizes")] = 1,
    layout: Annotated[
        str, typer.Option(help="mixed (dense areas + outliers) or compact")
    ] = "mixed",
    load: Annotated[
        str, typer.Option(help="moderate (~2 visits/week) or high (~4.5)")
    ] = "moderate",
) -> None:
    """Generate a synthetic scenario from the area's imputed buildings."""
    from map_routing.area.model import Area
    from map_routing.scenario.io import write_scenario
    from map_routing.synthetic.generator import SIZES, GeneratorConfig, generate

    if size not in SIZES:
        raise typer.BadParameter(f"size must be one of {list(SIZES)}")
    for option, value in (("layout", layout), ("load", load)):
        choices = get_args(GeneratorConfig.model_fields[option].annotation)
        if value not in choices:
            raise typer.BadParameter(
                f"{option} must be one of {list(choices)}", param_hint=f"--{option}"
            )
    settings = load_settings()
    area_dir = settings.area_dir(slug)
    cfg = GeneratorConfig(layout=layout, load=load)
    scenario = generate(area_dir, Area.load(area_dir), size, seed, cfg)
    out = write_scenario(scenario, settings.scenarios_dir / scenario.meta.name)
    counts = scenario.meta.synthetic.component_counts
    typer.echo(
        f"{len(scenario.locations):,} locations, {scenario.visits_per_week:,} visits "
        f"per week -> {out}"
    )
    typer.echo("  " + ", ".join(f"{k}: {v}" for k, v in counts.items()))


@scenario_app.command("map")
def scenario_map_cmd(
    path: Path,
    out: Annotated[Path | None, typer.Option(help="HTML file (default: <path>/map.html)")] = None,
) -> None:
    """Write an interactive map of a scenario's locations (open it in a browser)."""
    from map_routing.area.model import Area
    from map_routing.maps import missing_components, scenario_map
    from map_routing.scenario.io import read_scenario

    scenario = read_scenario(path)
    area = Area.load(load_settings().area_dir(scenario.meta.area_slug))
    target = out or path / "map.html"
    scenario_map(scenario, area).save(target)
    if missing_components(scenario):
        typer.echo("Note: no dense-area labels in this scenario; regenerate it to colour them.")
    typer.echo(f"Map of {len(scenario.locations):,} locations -> {target}")
    typer.echo(f"Open it with: map-routing view {target}")


@buildings_app.command("map")
def buildings_map_cmd(
    slug: str,
    colour_by: Annotated[
        str, typer.Option(help="residential, reason, floors-source or floors")
    ] = "reason",
    sample: Annotated[int, typer.Option(help="Show a random sample of this many buildings")] = 5000,
    all_buildings: Annotated[
        bool, typer.Option("--all", help="Show every building (slow above ~10,000)")
    ] = False,
    seed: Annotated[int, typer.Option(help="Seed for the random sample")] = 0,
    residential_only: Annotated[bool, typer.Option(help="Only residential buildings")] = False,
    out: Annotated[Path | None, typer.Option(help="HTML file (default: area folder)")] = None,
) -> None:
    """Write an interactive map of the imputed buildings (open it in a browser)."""
    import geopandas as gpd

    from map_routing.area.model import Area
    from map_routing.maps import COLOUR_BY, buildings_map

    if colour_by not in COLOUR_BY:
        raise typer.BadParameter(f"must be one of {list(COLOUR_BY)}", param_hint="--colour-by")
    if not all_buildings and sample < 1:
        raise typer.BadParameter("must be at least 1", param_hint="--sample")
    area_dir = load_settings().area_dir(slug)
    path = area_dir / "buildings.parquet"
    if not path.exists():
        raise typer.BadParameter(f"{path} missing; run `buildings impute {slug}` first")
    buildings = gpd.read_parquet(path)
    m = buildings_map(
        buildings,
        Area.load(area_dir),
        colour_by=colour_by,
        sample=None if all_buildings else sample,
        seed=seed,
        residential_only=residential_only,
    )
    suffix = "-residential" if residential_only else ""
    target = out or area_dir / f"buildings-{colour_by}{suffix}.html"
    m.save(target)
    typer.echo(f"Map -> {target}")
    typer.echo(f"Open it with: map-routing view {target}")


@app.command("view")
def view_cmd(
    file: Path,
    port: Annotated[int, typer.Option(help="Local port")] = 8765,
    no_browser: Annotated[bool, typer.Option("--no-browser", help="Only serve")] = False,
) -> None:
    """Open a generated map in the browser (served from http://127.0.0.1, so the
    OpenStreetMap background loads; opened as a plain file it would be blocked)."""
    from map_routing.maps import view

    if not file.is_file():
        raise typer.BadParameter(f"{file} not found")
    view(file, port=port, open_browser=not no_browser)


#: The web app as `make web-build` builds it: web/dist in this repository. Found from
#: this file's location, so it works when running from the repository (as `uv run`
#: does); an installed copy needs `--web-dir`.
WEB_DIST = Path(__file__).resolve().parents[2] / "web" / "dist"
HOST = "127.0.0.1"  # this machine only: the API has no authentication


@app.command("api")
def api_cmd(
    port: Annotated[int, typer.Option(help="Local port")] = 8000,
    reload: Annotated[bool, typer.Option(help="Restart on code changes (development)")] = False,
) -> None:
    """Run the read-only API on http://127.0.0.1 (try it at /docs)."""
    import uvicorn

    from map_routing.logs import logging_config

    # Printed before the server binds; if the port is taken, uvicorn's error follows.
    typer.echo(f"Starting the API on http://{HOST}:{port}  (docs: http://{HOST}:{port}/docs)")
    # An import string, not an app: restarting on changes needs to import it anew.
    uvicorn.run(
        "map_routing.api.app:app_factory",
        factory=True,
        host=HOST,
        port=port,
        reload=reload,
        log_config=logging_config(),
        log_level="warning",  # uvicorn's own lines: only problems
    )


@app.command("ui")
def ui_cmd(
    port: Annotated[int, typer.Option(help="Local port")] = 8000,
    no_browser: Annotated[bool, typer.Option("--no-browser", help="Only serve")] = False,
    web_dir: Annotated[
        Path,
        typer.Option(help="The built web app (outside the repository: where it was built)"),
    ] = WEB_DIST,
) -> None:
    """Open the web app: the API and the built web app from one server on
    http://127.0.0.1 (build the web app first with `make web-build`)."""
    if not (web_dir / "index.html").is_file():
        raise typer.BadParameter(
            f"{web_dir} holds no built web app; run `make web-build` first "
            "(outside the repository, pass --web-dir with the built app's folder)",
            param_hint="--web-dir",
        )
    from map_routing.api.app import create_app

    url = f"http://{HOST}:{port}"
    typer.echo(f"Starting map-routing on {url}  (Ctrl+C to stop)")
    serve(create_app(load_settings(), web_dir=web_dir), port, open_url=None if no_browser else url)


def serve(server_app: object, port: int, open_url: str | None = None) -> None:
    """Run `server_app` until Ctrl+C; open `open_url` in the browser once it listens
    (opening it earlier could show a "cannot connect" page)."""
    import threading

    import uvicorn

    from map_routing.logs import logging_config

    config = uvicorn.Config(
        server_app, host=HOST, port=port, log_config=logging_config(), log_level="warning"
    )
    server = uvicorn.Server(config)
    if open_url:
        threading.Thread(target=open_when_started, args=(server, open_url), daemon=True).start()
    server.run()


def open_when_started(server: uvicorn.Server, url: str, poll_s: float = 0.05) -> None:
    """Wait until the server listens, then open `url`; give up if it stops first
    (e.g. the port is taken, which uvicorn reports itself)."""
    import time
    import webbrowser

    while not server.started:
        if server.should_exit:
            return
        time.sleep(poll_s)
    webbrowser.open(url)
