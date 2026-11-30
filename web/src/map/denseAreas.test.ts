import { describe, expect, it } from "vitest";

import { circleRing, denseAreaDetails, denseAreaFeatures, METRES_PER_DEGREE } from "./denseAreas";

/** Distance in metres between two [lon, lat] points on a sphere (haversine formula).
 * The sphere is the one METRES_PER_DEGREE describes, so the test and the code agree
 * on how long a degree is. */
function distanceM([lon1, lat1]: number[], [lon2, lat2]: number[]): number {
  const R = (METRES_PER_DEGREE * 180) / Math.PI;
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const a =
    Math.sin(rad(lat2! - lat1!) / 2) ** 2 +
    Math.cos(rad(lat1!)) * Math.cos(rad(lat2!)) * Math.sin(rad(lon2! - lon1!) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

describe("circleRing", () => {
  // Thessaloniki, and further north, where degrees of longitude are much shorter.
  for (const [place, lon, lat] of [
    ["Thessaloniki", 22.94, 40.63],
    ["Trondheim", 10.4, 63.43],
  ] as const) {
    it(`puts every point the radius away from the centre (${place})`, () => {
      const ring = circleRing(lon, lat, 700, 16);
      expect(ring).toHaveLength(17); // 16 points, then the first again
      for (const point of ring) {
        expect(distanceM(point, [lon, lat])).toBeCloseTo(700, -1); // within 5 m
      }
    });
  }

  it("closes the ring: the last point is the first", () => {
    const ring = circleRing(22.94, 40.63, 700, 16);
    expect(ring).toHaveLength(17);
    expect(ring.at(-1)).toEqual(ring[0]);
  });

  it("spaces the points evenly around the centre", () => {
    const ring = circleRing(22.94, 40.63, 700, 16);
    expect(ring).toHaveLength(17);
    const steps = ring.slice(1).map((point, i) => distanceM(ring[i]!, point));
    // On a circle of 700 m with 16 points, neighbours are 2 × 700 × sin(π/16) apart.
    for (const step of steps) {
      expect(step).toBeCloseTo(2 * 700 * Math.sin(Math.PI / 16), -1);
    }
  });
});

const AREA1 = { group: "area1", lon: 22.94, lat: 40.63, sigma_m: 700, weight: 0.5 };

describe("denseAreaFeatures", () => {
  it("gives each dense area two circles and a pin, in its group's colour", () => {
    const { features } = denseAreaFeatures([AREA1], { area1: "#4e79a7" });
    expect(features.map((f) => [f.geometry.type, f.properties.kind, f.properties.colour])).toEqual([
      ["Polygon", "spread", "#4e79a7"],
      ["Polygon", "spread", "#4e79a7"],
      ["Point", "centre", "#4e79a7"],
    ]);
    expect(features.map((f) => f.properties.multiple)).toEqual([1, 2, undefined]);
    expect(features[2]!.geometry.coordinates).toEqual([22.94, 40.63]);
  });

  it("keeps a pin a pin even if the API adds fields named `kind` or `colour`", () => {
    const withClash = { ...AREA1, kind: "spread", colour: "#000000" };
    const { features } = denseAreaFeatures([withClash], { area1: "#4e79a7" });
    expect(features[2]!.properties).toMatchObject({ kind: "centre", colour: "#4e79a7" });
  });
});

describe("dense area popup", () => {
  it("shows the share and both spreads", () => {
    expect(denseAreaDetails(AREA1)).toHaveTextContent(
      "Dense areaarea1Planned share50% of locationsTypical spread700 mOuter circle1,400 m",
    );
  });
});
