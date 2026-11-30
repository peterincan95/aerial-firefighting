"""
Airports and runways the firefighting aircraft used during the time window.

Run after prep_flights.py, with the ArcGIS Pro Python:
  "C:/Program Files/ArcGIS/Pro/bin/Python/envs/arcgispro-py3/python.exe" scripts/prep_airports.py

Inputs (data/):
  airport_locations.json   OurAirports points (EPSG:3857 geometry; lon/lat in the attributes)
  runway_locations.json    FAA runway / helipad polygons (EPSG:4269)
  aircraft_locations.json  position reports (same file prep_flights.py reads)

An airport is kept when at least MIN_GROUND_REPORTS on-ground reports inside the time window
fall within USE_RADIUS of it (heliports: HELI_RADIUS). Runways are matched to kept airports by
distance and stored as rectangles (centre, unit direction, half length, half width).

Output (public/data/):
  airports.json   [{ident, name, type, x, z, elevation, aircraft, runways: [...]}] in world
                  space (origin at the wide box centre, +x east, -z north, metres)
"""

import json
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd
from pyproj import Transformer
from scipy.spatial import cKDTree
from shapely.geometry import shape

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
OUT = ROOT / "public" / "data"

WINDOW_START = datetime(2025, 1, 9, 14, 30, tzinfo=timezone.utc)   # keep in step with prep_flights.py
WINDOW_END = datetime(2025, 1, 10, 14, 30, tzinfo=timezone.utc)
AIRFIELD_TYPES = {"small_airport", "medium_airport", "large_airport"}
USE_RADIUS = 2500         # m — ground reports this close count for an airfield
HELI_RADIUS = 400         # m — and for a heliport
MIN_GROUND_REPORTS = 20
RUNWAY_RADIUS = 4000      # m — runway polygons this close to a kept airport belong to it
HELIPAD_RADIUS = 300
SHARED_FIELD = 1000     # m — a heliport this close to a kept airfield is part of it


def main():
    terrain = json.loads((OUT / "terrain.json").read_text(encoding="utf-8"))
    cx, cy = terrain["origin"]["easting"], terrain["origin"]["northing"]
    wide = terrain["wide"]["bounds"]
    to_utm = Transformer.from_crs("EPSG:4326", terrain["crs"], always_xy=True)

    gj = json.loads((DATA / "airport_locations.json").read_text(encoding="utf-8"))
    ap = pd.DataFrame([f["properties"] for f in gj["features"]])
    ap = ap[ap["airports_csv_type"].isin(AIRFIELD_TYPES | {"heliport"})].reset_index(drop=True)
    ap["e"], ap["n"] = to_utm.transform(ap["airports_csv_longitude_deg"].to_numpy(),
                                        ap["airports_csv_latitude_deg"].to_numpy())
    ap = ap[(ap.e >= wide["x0"]) & (ap.e <= wide["x1"]) & (ap.n >= wide["y0"]) & (ap.n <= wide["y1"])]
    ap = ap.reset_index(drop=True)

    gj = json.loads((DATA / "aircraft_locations.json").read_text(encoding="utf-8"))
    df = pd.DataFrame([f["properties"] for f in gj["features"]])
    df["lon"] = [f["geometry"]["coordinates"][0] for f in gj["features"]]
    df["lat"] = [f["geometry"]["coordinates"][1] for f in gj["features"]]
    w0, w1 = WINDOW_START.timestamp(), WINDOW_END.timestamp()
    ground = df[(df["Timestamp"] >= w0) & (df["Timestamp"] <= w1) & (df["Altitude"] <= 0)].copy()
    ground["e"], ground["n"] = to_utm.transform(ground["lon"].to_numpy(), ground["lat"].to_numpy())
    pts = ground[["e", "n"]].to_numpy()

    kept = []
    for heli, radius in ((False, USE_RADIUS), (True, HELI_RADIUS)):
        sub = ap[(ap["airports_csv_type"] == "heliport") == heli]
        d, i = cKDTree(sub[["e", "n"]].to_numpy()).query(pts)
        near = ground.assign(ap=sub.index.to_numpy()[i], d=d)
        near = near[near.d < radius]
        for idx, g in near.groupby("ap"):
            if len(g) >= MIN_GROUND_REPORTS:
                kept.append((idx, len(g), g["Callsign"].nunique()))

    # A heliport on the grounds of a kept airfield (e.g. Barton Heliport at Whiteman) would draw
    # a second marker on top of it: fold it into the airfield instead
    fields = [k for k in kept if ap.loc[k[0], "airports_csv_type"] != "heliport"]
    merged = []
    for k in kept:
        if ap.loc[k[0], "airports_csv_type"] == "heliport":
            host = min(fields, key=lambda f: np.hypot(ap.loc[f[0]].e - ap.loc[k[0]].e,
                                                     ap.loc[f[0]].n - ap.loc[k[0]].n), default=None)
            if host and np.hypot(ap.loc[host[0]].e - ap.loc[k[0]].e,
                                 ap.loc[host[0]].n - ap.loc[k[0]].n) < SHARED_FIELD:
                print(f"{ap.loc[k[0], 'airports_csv_name']} shares {ap.loc[host[0], 'airports_csv_name']}'s field; merged")
                continue
        merged.append(k)
    kept = merged

    rw = json.loads((DATA / "runway_locations.json").read_text(encoding="utf-8"))
    nad83 = Transformer.from_crs("EPSG:4269", terrain["crs"], always_xy=True)
    runways = []
    for f in rw["features"]:
        poly = shape(f["geometry"])
        ring = np.array(poly.exterior.coords)
        e, n = nad83.transform(ring[:, 0], ring[:, 1])
        rect = np.array(shape({"type": "Polygon", "coordinates": [list(zip(e, n))]})
                        .minimum_rotated_rectangle.exterior.coords)[:4]
        a, b = rect[1] - rect[0], rect[2] - rect[1]
        along, across = (a, b) if np.hypot(*a) >= np.hypot(*b) else (b, a)
        length, width = np.hypot(*along), np.hypot(*across)
        u = along / max(length, 1e-6)
        if u[1] < 0 or (u[1] == 0 and u[0] < 0):
            u = -u
        c = rect.mean(axis=0)
        runways.append({"designator": f["properties"]["DESIGNATOR"],
                        "surface": f["properties"]["COMP_CODE"],
                        "e": c[0], "n": c[1], "u": u, "length": length, "width": width})
    rw_xy = np.array([[r["e"], r["n"]] for r in runways])

    out = []
    for idx, reports, aircraft in sorted(kept, key=lambda k: -k[1]):
        a = ap.loc[idx]
        heli = a["airports_csv_type"] == "heliport"
        dist = np.hypot(rw_xy[:, 0] - a.e, rw_xy[:, 1] - a.n)
        mine = []
        for j in np.flatnonzero(dist < (HELIPAD_RADIUS if heli else RUNWAY_RADIUS)):
            r = runways[j]
            is_pad = str(r["designator"]).upper().startswith("H")
            if is_pad != heli:
                continue
            mine.append({
                "designator": r["designator"],
                "surface": r["surface"],
                "x": round(r["e"] - cx, 1),
                "z": round(-(r["n"] - cy), 1),
                # unit direction in world x/z
                "dx": round(float(r["u"][0]), 5),
                "dz": round(float(-r["u"][1]), 5),
                "halfLength": round(r["length"] / 2, 1),
                "halfWidth": round(r["width"] / 2, 1),
            })
        out.append({
            "ident": a["airports_csv_ident"],
            "name": a["airports_csv_name"],
            "type": a["airports_csv_type"],
            "x": round(a.e - cx, 1),
            "z": round(-(a.n - cy), 1),
            "elevation": round(float(a["airports_csv_elevation_ft"] or 0) * 0.3048, 1),
            "aircraft": int(aircraft),
            "groundReports": int(reports),
            "runways": mine,
        })
        print(f"{a['airports_csv_ident']:6} {a['airports_csv_name'][:40]:40} {reports:5} reports "
              f"{aircraft:3} aircraft  {len(mine)} runways/pads")

    (OUT / "airports.json").write_text(json.dumps(out, indent=1, ensure_ascii=False), encoding="utf-8")
    print(f"airports.json: {len(out)} airports, {sum(len(a['runways']) for a in out)} runways/pads")


if __name__ == "__main__":
    main()
