import { test as base, expect, type Page } from "@playwright/test";

import { BASEMAP_STYLE } from "../src/map/style";

const AREAS = [
  {
    slug: "testville",
    name: "Testville",
    data_date: "2026-11-21T20:21:02Z",
    bounds: { west: 22.9, south: 40.6, east: 22.97, north: 40.655 },
    has_buildings: true,
  },
  {
    slug: "otherville",
    name: "Otherville",
    data_date: null,
    bounds: { west: 17.0, south: 48.0, east: 17.1, north: 48.1 },
    has_buildings: false,
  },
];

function detail(area: (typeof AREAS)[number]) {
  const { west: w, south: s, east: e, north: n } = area.bounds;
  const ring = [
    [w, s],
    [e, s],
    [e, n],
    [w, n],
    [w, s],
  ];
  return { ...area, boundary: { type: "Polygon", coordinates: [ring] } };
}

/** Latitude halfway between two others on the map. Web maps stretch north-south
 * (Web Mercator), so this is not the plain average. */
function mercatorMiddle(south: number, north: number) {
  const y = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
  const middle = (y(south) + y(north)) / 2;
  return ((2 * Math.atan(Math.exp(middle)) - Math.PI / 2) * 180) / Math.PI;
}

/** The area's centre as the map shows it: the map centres on the area, so a click in
 * the middle of the map lands here. */
function centre(area: (typeof AREAS)[number]) {
  const { west: w, south: s, east: e, north: n } = area.bounds;
  return [(w + e) / 2, mercatorMiddle(s, n)];
}

/** Two buildings: one at the centre of the area, where the map centres it, and one in a
 * corner. The legend category names the colouring, so a test can see it change. */
function buildings(area: (typeof AREAS)[number], colourBy: string) {
  const { west: w, south: s } = area.bounds;
  const feature = (osmId: string, coordinates: number[]) => ({
    type: "Feature",
    geometry: { type: "Point", coordinates },
    properties: {
      osm_id: osmId,
      building: "apartments",
      residential: true,
      reason: "building=apartments",
      floors: 6,
      floors_source: "osm",
      footprint_m2: 420,
      address: "Testova 1",
      category: `by ${colourBy}`,
    },
  });
  return {
    type: "FeatureCollection",
    features: [feature("w1", centre(area)), feature("w2", [w + 0.001, s + 0.001])],
    colour_by: colourBy,
    total: 2,
    shown: 2,
    sampled: false,
    seed: 0,
    legend: {
      title: `${area.name}: 2 of 2 buildings`,
      subtitle: `Colour: ${colourBy}`,
      items: [{ value: `by ${colourBy}`, count: 2, description: "test category" }],
      footer: "Each dot is one building.",
      note: "",
    },
  };
}

/** One scenario with a location at the area's centre (like the building there), and
 * a dense area away from it, so its pin does not cover that location. */
function scenario(area: (typeof AREAS)[number]) {
  const { west: w, south: s, east: e, north: n } = area.bounds;
  const summary = {
    name: `${area.slug}-small-s1`,
    area_slug: area.slug,
    source: "synthetic",
    created: "2026-11-26T11:01:40Z",
    seed: 1,
    size: "small",
    layout: "mixed",
    load: "moderate",
    locations: 1,
    visits_per_week: 3,
  };
  const location = {
    type: "Feature",
    geometry: { type: "Point", coordinates: centre(area) },
    properties: {
      id: "b0001",
      group: "area1",
      osm_id: "w1",
      address: "Testova 1",
      floors: 6,
      floors_source: "osm",
      footprint_m2: 420,
      visits_per_week: 3,
      duration_min: 33,
      allowed_days: ["Mon", "Tue", "Wed", "Thu", "Fri"],
    },
  };
  const detail = {
    type: "FeatureCollection",
    summary,
    features: [location],
    dense_areas: [
      { group: "area1", lon: w + 0.75 * (e - w), lat: s + 0.75 * (n - s), sigma_m: 300, weight: 1 },
    ],
    legend: {
      title: `${summary.name}: 1 location`,
      subtitle: "",
      items: [{ value: "area1", count: 1, description: "dense area 1" }],
      footer: "",
      note: "",
    },
  };
  return { summary, detail };
}

/** Fake API and a plain basemap (no tiles), so the test needs no services or network. */
async function fakeBackend(page: Page) {
  await page.route("**/api/areas", (route) => route.fulfill({ json: AREAS }));
  for (const area of AREAS) {
    await page.route(`**/api/areas/${area.slug}`, (route) => route.fulfill({ json: detail(area) }));
    await page.route(new RegExp(`/api/areas/${area.slug}/buildings\\?`), (route) => {
      const colourBy = new URL(route.request().url()).searchParams.get("colour_by") ?? "";
      return route.fulfill({ json: buildings(area, colourBy) });
    });
    const { summary, detail: scenarioDetail } = scenario(area);
    await page.route(new RegExp(`/api/scenarios\\?area=${area.slug}$`), (route) =>
      route.fulfill({ json: [summary] }),
    );
    await page.route(`**/api/scenarios/${summary.name}`, (route) =>
      route.fulfill({ json: scenarioDetail }),
    );
  }
  await page.route(BASEMAP_STYLE, (route) =>
    route.fulfill({
      json: {
        version: 8,
        sources: {},
        layers: [{ id: "background", type: "background", paint: { "background-color": "#eee" } }],
      },
    }),
  );
}

/**
 * Two automatic fixtures, set up before every test: the fake backend, and a check that
 * fails the test on any error in the page (an exception, or an error MapLibre reports
 * on the console, e.g. an invalid layer style). The check runs after the test body,
 * so a test only describes what the user does and sees.
 */
const test = base.extend<{ fakeApi: void; noErrors: void }>({
  fakeApi: [
    async ({ page }, use) => {
      await fakeBackend(page);
      await use();
    },
    { auto: true },
  ],
  noErrors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("console", (message) => {
        if (message.type() === "error") errors.push(message.text());
      });
      await use();
      expect(errors).toEqual([]);
    },
    { auto: true },
  ],
});

test("the map loads and follows the chosen area", async ({ page }) => {
  await page.goto("/");
  const map = page.getByTestId("map");
  // Only true once MapLibre has fully loaded (its worker included) and drawn the area.
  await expect(map).toHaveAttribute("data-ready", "true");
  await expect(page.getByText("2026-11-21")).toBeVisible();

  await page.getByLabel("Area").selectOption("otherville");
  await expect(page.getByText("unknown (not fetched)")).toBeVisible();
  await expect(map).toHaveAttribute("data-ready", "true");
});

test("buildings are drawn, follow the colouring and show details on click", async ({ page }) => {
  await page.goto("/");
  const map = page.getByTestId("map");
  const legend = page.getByRole("region", { name: "Legend" });
  await expect(map).toHaveAttribute("data-buildings", "2");
  await expect(legend).toContainText("by reason (2) test category");

  await page.getByLabel("Colour by").selectOption("floors");
  await expect(legend).toContainText("by floors (2)");
  await expect(map).toHaveAttribute("data-buildings", "2");

  // The building at the area's centre is at the map's centre.
  await map.click();
  await expect(page.locator(".maplibregl-popup")).toContainText("AddressTestova 1");
});

test("the scenario view draws the locations and shows details on click", async ({ page }) => {
  await page.goto("/");
  const map = page.getByTestId("map");
  await expect(map).toHaveAttribute("data-buildings", "2");
  await page.getByRole("radio", { name: "Scenario" }).check();
  await expect(page.getByRole("region", { name: "Legend" })).toContainText(
    "area1 (1) dense area 1",
  );
  await expect(map).toHaveAttribute("data-locations", "1");
  await expect(map).toHaveAttribute("data-buildings", "");

  // The location at the area's centre is at the map's centre.
  await map.click();
  await expect(page.locator(".maplibregl-popup")).toContainText("Visits per week3");
});

test("switching to the scenario and back keeps the buildings' colouring", async ({ page }) => {
  await page.goto("/");

  const map = page.getByTestId("map");
  const legend = page.getByRole("region", { name: "Legend" });

  await expect(page.getByRole("radio", { name: "Buildings" })).toBeChecked();
  // colour the buildings by floors, and wait until the legend shows it;
  await page.getByLabel("Colour by").selectOption("floors");
  await expect(legend).toContainText("by floors (2)");
  await expect(map).toHaveAttribute("data-buildings", "2");
  // switch to the scenario view, and wait until its location is drawn;
  await page.getByRole("radio", { name: "Scenario" }).check();
  await expect(map).toHaveAttribute("data-locations", "1");
  await expect(map).toHaveAttribute("data-buildings", "");
  // switch back to the buildings;
  await page.getByRole("radio", { name: "Buildings" }).check();
  // check that the buildings are back, still coloured by floors (the choice,
  // the legend and the map), and that no scenario location is left on the map.
  await expect(page.getByLabel("Colour by")).toHaveValue("floors");
  await expect(legend).toContainText("by floors (2)");
  await expect(map).toHaveAttribute("data-buildings", "2");
  await expect(map).toHaveAttribute("data-locations", "");
});
