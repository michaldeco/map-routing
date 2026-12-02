"""Legend content (`legends.py`): categories, their order and their explanations.

The API tests check that legends arrive; these check what they say, case by case.
"""

from datetime import UTC, datetime
from typing import get_args

import geopandas as gpd
import numpy as np
import pandas as pd
import pytest

from map_routing import legends
from map_routing.api.models import ColourBy
from map_routing.geo import WGS84
from map_routing.scenario.schema import Location, Scenario, ScenarioMeta


def buildings(floors: list[float]) -> gpd.GeoDataFrame:
    n = len(floors)
    df = pd.DataFrame({"osm_id": [f"w{i}" for i in range(n)], "floors": floors})
    return gpd.GeoDataFrame(df, geometry=gpd.points_from_xy([22.95] * n, [40.62] * n), crs=WGS84)


def scenario(groups: list[str | None]) -> Scenario:
    locations = [
        Location(id=f"b{i}", lat=40.62, lon=22.95, visits_per_week=1, duration_min=30, component=g)
        for i, g in enumerate(groups)
    ]
    meta = ScenarioMeta(
        name="t", area_slug="t", source="import", created=datetime(2026, 12, 2, tzinfo=UTC)
    )
    return Scenario(meta=meta, locations=locations)


def test_sample_is_reproducible_and_never_larger_than_the_data():
    b = buildings([1.0] * 20)
    first, total = legends.sample_buildings(b, 5, seed=1)
    again, _ = legends.sample_buildings(b, 5, seed=1)
    assert total == 20 and first.osm_id.tolist() == again.osm_id.tolist() and len(first) == 5
    assert len(legends.sample_buildings(b, None, seed=1)[0]) == 20
    assert len(legends.sample_buildings(b, 100, seed=1)[0]) == 20


@pytest.mark.parametrize(
    "floors,band", [(2.4, "1–2 floors"), (2.6, "3–4 floors"), (9.5, "10+ floors")]
)
def test_floor_band_rounds(floors, band):
    assert legends.floor_band(floors) == band


def test_floor_bands_in_natural_order_with_unknown_as_its_own_row():
    values = legends.categories(buildings([12.0, 1.0, 3.0, np.nan, 12.0, 12.0]), "floors")
    assert legends.ordered_counts(values, "floors") == [
        ("1–2 floors", 1),
        ("3–4 floors", 1),
        ("10+ floors", 3),  # the most frequent, still after the lower bands
        ("unknown", 1),
    ]


def test_scenario_groups_sorted_by_area_number_with_outliers_last():
    groups = ["outlier", "area10", "area2", "area1", "area2", None]
    assert legends.scenario_groups(scenario(groups)) == [
        ("area1", 1),
        ("area2", 2),
        ("area10", 1),  # numeric order, not "area1", "area10", "area2"
        ("location", 1),  # a location without a group label
        ("outlier", 1),
    ]


def test_every_scenario_group_is_explained():
    """Including locations without a dense-area label (e.g. imported ones), which
    would otherwise get a legend row without a word."""
    assert legends.describe_group("outlier", [])
    assert legends.describe_group(legends.LOCATION_GROUP, [])


@pytest.mark.parametrize(
    "colour_by,value,expected",
    [
        ("floors-source", "neighbours_300m", "within 300 m"),
        ("floors-source", "neighbours_1000m", "within 1000 m"),
        ("floors-source", "area_median", "area's typical value"),
        ("floors-source", "osm", "tagged in OpenStreetMap"),
        ("reason", "building=apartments", "names its type: apartments"),
        ("reason", "amenity=place_of_worship", "used as: place of worship"),
        ("reason", "footprint<150", "under 150 m²"),
        ("reason", "footprint>5000", "over 5000 m²"),
        ("reason", "outside residential land use", "outside residential zones"),
        ("residential", "excluded", "not a home"),
        ("floors", "unknown", "no number of floors"),
        ("reason", "other", "grouped"),
    ],
)
def test_legend_entries_are_explained(colour_by, value, expected):
    assert expected in legends.explain(colour_by, value)


def test_every_imputation_source_and_reason_has_an_explanation():
    """Values produced by the imputation rules must not show up unexplained."""
    sources = [
        "osm",
        "height",
        "neighbours_300m",
        "area_median",
        "area_distribution",
        "default_median",
        "default_distribution",
        "none",
    ]
    reasons = [
        "footprint ok, residential land use",
        "outside residential land use",
        "footprint ok",
        "footprint<150",
        "footprint>5000",
        "building=yes",
        "amenity=school",
    ]
    assert all(legends.explain("floors-source", v) for v in sources)
    assert all(legends.explain("reason", v) for v in reasons)


def test_every_colouring_and_the_scenario_legend_have_their_texts():
    """A colouring the API accepts but without a subtitle would fail with a 500."""
    assert set(legends.COLOUR_BY_SUBTITLE) == set(get_args(ColourBy))
    assert all(legends.COLOUR_BY_SUBTITLE.values())
    assert legends.SCENARIO_SUBTITLE and legends.SCENARIO_FOOTER and legends.BUILDINGS_FOOTER
