# M2 implementation plan: travel times

## Context

M1 produced areas, imputed buildings and scenarios (up to 1,000 locations); the web
app shows them on a map. Every later milestone (M3 clustering, M4 weekdays, M5
routes, M6 workforce) needs to know how long it takes to walk between locations. M2
provides those walking times and distances, behind a provider interface, so the
engine only ever sees arrays and never a particular service.

Goal: walking times (seconds) and distances (metres) between all locations of a
scenario, e.g. 1,000 × 1,000, from a self-hosted OSRM; a straight-line estimate as
a baseline that needs no service; and a way to check the numbers by eye on the map.

## Design

```
 engine (M3+), CLI, API
        │  points -> Matrix(durations_s, distances_m)
        ▼
 TravelTimes (protocol)                RouteGeometry (protocol)
   ├── StraightLineTravelTimes           ├── StraightLineRoute
   └── OsrmTravelTimes ── cache          └── OsrmRoute
             │ HTTP /table                         │ HTTP /route
             ▼                                     ▼
       osrm-routed in podman (foot profile, CH), one per area
             ▲
       osrm prepare: extract + contract on data/areas/<slug>/area.osm.pbf
```

- **Ports and adapters**, as `Geocoder` in M1: the protocols live in
  `providers/`, each adapter owns its batching, limits, retries and cache.
- **Straight line**: great-circle distance × detour factor (default 1.3; real
  walking routes are usually 20–40 % longer) ÷ walking speed (default 5 km/h).
  For tests, and the baseline M8 compares against.
- **OSRM**: the official image, pinned to an exact version
  (`ghcr.io/project-osrm/osrm-backend`), run with podman. Foot profile,
  contraction hierarchies (CH: faster for whole matrices than the default MLD,
  which only pays off when weights change). `--max-table-size` raised for
  1,000 × 1,000; larger matrices are requested in blocks.
- **Cache** keyed by provider, profile and the point set, so results from
  different providers never mix. On disk under `data/cache/travel/`.
- **Matrices** saved next to the scenario as `.npz` (about 8 MB for 1,000²,
  two arrays; gitignored, always rebuildable).
- **Settings**: provider (`osrm` or `straight`), OSRM URL, walking speed and
  detour factor; defaults in code, overridable like the existing settings.

## Data layout

```
data/osrm/<slug>/            prepared OSRM graph (gitignored)
data/cache/travel/           cached matrices per provider/profile/points (gitignored)
data/scenarios/<name>/travel-<provider>.npz   the scenario's matrix (gitignored)
```

## PRs (about 200 changed lines each)

| PR | Branch | Content | Exercise |
|---|---|---|---|
| M2a | `travel-port` | `TravelTimes` protocol, `Matrix`, straight-line adapter; this plan | Python: great-circle distances between all points (numpy) |
| M2b | `osrm-setup` | `osrm prepare <area>` and `osrm serve <area>` (podman); command tests, integration test only where podman is available | Python: build one podman command |
| M2c | `osrm-adapter` | `OsrmTravelTimes` on `/table`: blocks for large matrices, disk cache; tests with a fake HTTP server | Python: split a matrix request into blocks |
| M2d | `travel-command` | `scenario travel-times <scenario> --provider osrm\|straight`: saves the matrix, prints a common-sense summary (median speed, unreachable pairs, longest walks) | Python: the summary figures (numpy) |
| M2e | `travel-api` | API: walking times from one location to its nearest neighbours, from the saved matrix | Python: the k nearest from one matrix row |
| M2f | `web-walk-times` | Web: click a location, see lines to its 5 nearest neighbours labelled with minutes | TypeScript |
| M2g | `route-geometry` | `RouteGeometry` (OSRM `/route`, straight line); the web app draws the walking path for a chosen pair | TypeScript |

A PR that grows past about 200 lines is split before it is pushed (e.g. M2c into
blocks and cache). Every PR has one exercise (phase 2: `TODO(exercise)` with a failing
test): Python in the backend PRs, TypeScript in the web PRs. The pieces listed are
a first guess; each is chosen when its PR is written.

## Checks

- Unit tests without services: straight-line numbers on known distances, block
  splitting, cache keys (provider and profile separate), OSRM responses from a
  fake server, unreachable pairs (`null` from OSRM).
- Integration, marked and skipped without podman: prepare a tiny extract, start
  the server, one small matrix.
- By hand, both areas (Thessaloniki, Petržalka): median walking speed near
  5 km/h; OSRM distances mostly 1.1–1.5 × the straight line; no large blocks of
  unreachable pairs; on the map, the 5 nearest neighbours and their minutes look
  plausible.

## Out of scope for M2

Google and other commercial providers (prepared by the interface only; their terms
need a separate look), public transport, time-dependent travel times, and using
the matrices (M3 onwards).
