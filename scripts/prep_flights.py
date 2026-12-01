"""
Turn the FlightAware aircraft positions into trail data for the app.

Run after prep_terrain.py, with the ArcGIS Pro Python:
  "C:/Program Files/ArcGIS/Pro/bin/Python/envs/arcgispro-py3/python.exe" scripts/prep_flights.py

Inputs:
  data/aircraft_locations.json   one point per position report (WGS84 lon/lat, altitude in m)
  public/data/terrain.json       grids written by prep_terrain.py
  scripts/.cache/heights_*.npy   full-resolution heights written by prep_terrain.py

Outputs (public/data/):
  flights.bin   float32 [x, y, z, t] per point, grouped by track, each track sorted by t
  meta.json     terrain.json + tracks, roles and timing

A track is one continuous stretch of one aircraft: a new track starts at each new flight
(SRC_Flight) and wherever reports stop for more than MAX_GAP seconds. Aircraft parked or
taxiing (altitude 0, slow) are dropped. Altitudes are smoothed lightly and kept at least
MIN_AGL above both the true ground and the (coarser) rendered terrain mesh.
"""

import json
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd
from pyproj import Transformer
from scipy.ndimage import map_coordinates

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
OUT = ROOT / "public" / "data"
TMP = ROOT / "scripts" / ".cache"

MAX_GAP = 300           # s — longer silences split a track
TAXI_SPEED = 40         # kt — on-ground reports slower than this are dropped
ALT_SMOOTH = 5          # samples, centred moving average on altitude
MIN_AGL = 15.0          # m — keep traces at least this far above the ground
# Time window shown in the app: 07:30 PST Jan 9 to midnight (00:00 PST Jan 10) 2025 (PST = UTC-8).
# Reports outside it are dropped; the timeline starts at WINDOW_START and runs the full window.
WINDOW_START = datetime(2025, 1, 9, 15, 30, tzinfo=timezone.utc)
WINDOW_END = datetime(2025, 1, 10, 8, 0, tzinfo=timezone.utc)


def ground_heights(terrain, e, n):
    """max(true ground, rendered mesh surface): the narrow level wins inside the narrow box."""
    g = np.full(e.shape, np.nan)
    for name in ("wide", "narrow"):
        lv = terrain[name]
        full = np.load(TMP / f"heights_{name}.npy")
        mesh_step = (lv["mapCols"] - 1) // (lv["cols"] - 1)
        b = lv["bounds"]
        fpx = (b["x1"] - b["x0"]) / (full.shape[1] - 1)

        def bil(grid, step):
            c = (e - b["x0"]) / step
            r = (b["y1"] - n) / step
            inside = (c >= 0) & (r >= 0) & (c <= grid.shape[1] - 1) & (r <= grid.shape[0] - 1)
            out = np.full(e.shape, np.nan)
            out[inside] = map_coordinates(grid, [r[inside], c[inside]], order=1)
            return out

        h = np.fmax(bil(full, fpx), bil(full[::mesh_step, ::mesh_step], fpx * mesh_step))
        g = np.where(np.isnan(h), g, h)          # narrow overwrites wide where it exists
    return np.nan_to_num(g, nan=0.0)


def main():
    terrain = json.loads((OUT / "terrain.json").read_text(encoding="utf-8"))
    cx, cy = terrain["origin"]["easting"], terrain["origin"]["northing"]

    gj = json.loads((DATA / "aircraft_locations.json").read_text(encoding="utf-8"))
    df = pd.DataFrame([f["properties"] for f in gj["features"]])
    df["lon"] = [f["geometry"]["coordinates"][0] for f in gj["features"]]
    df["lat"] = [f["geometry"]["coordinates"][1] for f in gj["features"]]
    df["Type"] = df["Type"].str.strip()
    n_raw = len(df)

    w0, w1 = WINDOW_START.timestamp(), WINDOW_END.timestamp()
    outside = (df["Timestamp"] < w0) | (df["Timestamp"] > w1)
    df = df[~outside]
    print(f"{outside.sum()} reports outside the time window dropped")
    parked = (df["Altitude"] <= 0) & (df["Speed"] < TAXI_SPEED)
    df = df[~parked]
    df = df.sort_values(["Callsign", "Timestamp"]).drop_duplicates(["Callsign", "Timestamp"])
    print(f"{n_raw} reports, {parked.sum()} parked/taxiing dropped, {len(df)} kept")

    e, n = Transformer.from_crs("EPSG:4326", terrain["crs"], always_xy=True).transform(
        df["lon"].to_numpy(), df["lat"].to_numpy())
    df["e"], df["n"] = e, n
    df["ground"] = ground_heights(terrain, e, n)

    # Split into tracks
    new_ac = df["Callsign"].ne(df["Callsign"].shift())
    new_flight = df["SRC_Flight"].ne(df["SRC_Flight"].shift())
    gap = df["Timestamp"].diff().fillna(0) > MAX_GAP
    df["track"] = (new_ac | new_flight | gap).cumsum() - 1
    sizes = df.groupby("track")["track"].transform("size")
    df = df[sizes >= 2]

    t0 = int(w0)
    roles = sorted(df["Role"].unique())

    tracks, chunks, cursor = [], [], 0
    below = 0
    for tid, g in df.groupby("track", sort=False):
        alt = g["AltitudeMeters"].to_numpy(dtype=np.float64)
        on_ground = g["Altitude"].to_numpy() <= 0
        k = min(ALT_SMOOTH, len(alt) | 1)
        pad = np.pad(alt, (k // 2, k // 2), mode="edge")
        alt = np.convolve(pad, np.ones(k) / k, mode="valid")
        ground = g["ground"].to_numpy()
        alt[on_ground] = ground[on_ground]
        floor = ground + MIN_AGL
        below += int(((alt < floor) & ~on_ground).sum())
        y = np.maximum(alt, floor)
        t = (g["Timestamp"].to_numpy() - t0).astype(np.float64)
        pts = np.stack([g["e"].to_numpy() - cx, y, -(g["n"].to_numpy() - cy), t], axis=1)
        chunks.append(pts.astype(np.float32))
        first = g.iloc[0]
        tracks.append({
            "callsign": first["Callsign"],
            "role": roles.index(first["Role"]),
            "type": first["Type"],
            "operator": first["Operator"],
            "start": cursor,
            "count": len(g),
            "tStart": float(t[0]),
            "tEnd": float(t[-1]),
        })
        cursor += len(g)

    pts = np.concatenate(chunks)
    pts.astype("<f4").tofile(OUT / "flights.bin")
    print(f"flights.bin {len(pts)} points, {len(tracks)} tracks, "
          f"{df['Callsign'].nunique()} aircraft; {below} airborne points lifted to {MIN_AGL:g} m AGL")

    meta = {
        "terrain": terrain,
        "flights": {"file": "flights.bin", "stride": 4, "count": int(len(pts))},
        "roles": roles,
        "startTime": datetime.fromtimestamp(t0, timezone.utc).isoformat().replace("+00:00", "Z"),
        "duration": float(w1 - w0),
        "tracks": tracks,
    }
    (OUT / "meta.json").write_text(json.dumps(meta, indent=1, ensure_ascii=False), encoding="utf-8")
    print(f"meta.json written ({meta['startTime']}, {meta['duration'] / 3600:.1f} h)")


if __name__ == "__main__":
    main()
