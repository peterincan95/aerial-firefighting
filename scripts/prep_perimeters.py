"""
Fire perimeters through the time window, as signed-distance fields the terrain shader can drape
and blend between.

Run after prep_flights.py (it needs meta.json's start time), with the ArcGIS Pro Python:
  "C:/Program Files/ArcGIS/Pro/bin/Python/envs/arcgispro-py3/python.exe" scripts/prep_perimeters.py

Input (data/):
  fire_perimeter.geojson   versions of the Palisades perimeter (WGS84). Each version is current
                           from GDB_FROM_DATE to GDB_TO_DATE (ms since epoch).

Each version that is current at some point in the time window is rasterised on one grid around
the fire and turned into a signed distance to its edge (metres, negative inside), clamped to
±RANGE and stored as a byte. Versions are packed four to an RGBA texture.

Outputs (public/data/):
  perimeters.bin    uint8 RGBA, one cols × rows layer per group of 4 versions, row 0 = north
  perimeters.json   grid, world bounds, encoding and the versions with their start times
"""

import json
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
from osgeo import gdal, ogr, osr
from pyproj import Transformer
from scipy.ndimage import distance_transform_edt
from shapely.geometry import shape
from shapely.ops import transform as shp_transform
from shapely.validation import make_valid

gdal.UseExceptions()

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
OUT = ROOT / "public" / "data"

CELL = 20            # m per texel
SUPERSAMPLE = 4      # distances are computed on a CELL / SUPERSAMPLE grid, then averaged down
MARGIN = 3000        # m of space around the largest perimeter
RANGE = 1500         # m — distances are clamped to ±RANGE (the byte covers that span)


def signed_distance(geom_utm, x0, y1, cols, rows, cell):
    """Signed distance (m) to the polygon edge on a north-up grid, negative inside."""
    drv = gdal.GetDriverByName("MEM")
    ds = drv.Create("", cols, rows, 1, gdal.GDT_Byte)
    ds.SetGeoTransform((x0, cell, 0, y1, 0, -cell))
    srs = osr.SpatialReference()
    srs.ImportFromEPSG(26911)
    ds.SetProjection(srs.ExportToWkt())
    mem = (ogr.GetDriverByName("MEM") or ogr.GetDriverByName("Memory")).CreateDataSource("")
    layer = mem.CreateLayer("p", srs, ogr.wkbMultiPolygon)
    feat = ogr.Feature(layer.GetLayerDefn())
    feat.SetGeometry(geom_utm)
    layer.CreateFeature(feat)
    gdal.RasterizeLayer(ds, [1], layer, burn_values=[1])
    inside = ds.GetRasterBand(1).ReadAsArray().astype(bool)
    d_out = distance_transform_edt(~inside) * cell
    d_in = distance_transform_edt(inside) * cell
    # half a cell either side so the zero crossing sits on the edge
    return np.where(inside, -(d_in - cell / 2), d_out - cell / 2)


def main():
    meta = json.loads((OUT / "meta.json").read_text(encoding="utf-8"))
    terrain = meta["terrain"]
    cx, cy = terrain["origin"]["easting"], terrain["origin"]["northing"]
    t0 = datetime.fromisoformat(meta["startTime"].replace("Z", "+00:00")).timestamp()
    t1 = t0 + meta["duration"]

    gj = json.loads((DATA / "fire_perimeter.geojson").read_text(encoding="utf-8"))
    to_utm = Transformer.from_crs("EPSG:4326", "EPSG:26911", always_xy=True)

    versions = []
    for f in gj["features"]:
        p = f["properties"]
        start, end = p["GDB_FROM_DATE"] / 1000, (p["GDB_TO_DATE"] or 1e13) / 1000
        if end <= t0 or start >= t1:
            continue                          # never current during the window
        g = shp_transform(to_utm.transform, make_valid(shape(f["geometry"])))
        versions.append({"start": start, "end": end, "geom": ogr.CreateGeometryFromWkb(g.wkb),
                         "acres": p["GISAcres"], "bbox": np.array([g.bounds])})
    versions.sort(key=lambda v: v["start"])
    if not versions:
        raise SystemExit("no perimeter is current during the time window")

    allb = np.concatenate([v["bbox"] for v in versions])
    x0 = np.floor((allb[:, 0].min() - MARGIN) / CELL) * CELL
    y0 = np.floor((allb[:, 1].min() - MARGIN) / CELL) * CELL
    x1 = np.ceil((allb[:, 2].max() + MARGIN) / CELL) * CELL
    y1 = np.ceil((allb[:, 3].max() + MARGIN) / CELL) * CELL
    cols, rows = int((x1 - x0) / CELL), int((y1 - y0) / CELL)
    s = SUPERSAMPLE

    layers = int(np.ceil(len(versions) / 4))
    data = np.full((layers, rows, cols, 4), 255, np.uint8)      # 255 = far outside
    for k, v in enumerate(versions):
        d = signed_distance(v["geom"], x0, y1, cols * s, rows * s, CELL / s)
        d = d.reshape(rows, s, cols, s).mean(axis=(1, 3))
        enc = np.clip(np.round((d / RANGE * 0.5 + 0.5) * 255), 0, 255).astype(np.uint8)
        data[k // 4, :, :, k % 4] = enc
        print(f"version {k}: from {datetime.fromtimestamp(v['start'], timezone.utc):%Y-%m-%d %H:%M}Z "
              f"{v['acres']:.0f} acres, {(d < 0).sum() * CELL * CELL / 4046.86:.0f} acres rasterised")

    data.tofile(OUT / "perimeters.bin")
    out = {
        "file": "perimeters.bin",
        "cols": cols, "rows": rows, "layers": layers,
        "cell": CELL,
        "range": RANGE,                 # byte b → distance (b / 255 - 0.5) * 2 * range metres
        # world-space edges of the grid (texel centres are half a cell in)
        "xMin": x0 - cx, "xMax": x1 - cx, "zMin": -(y1 - cy), "zMax": -(y0 - cy),
        "versions": [{"t": round(v["start"] - t0, 1), "acres": round(v["acres"], 1),
                      "from": datetime.fromtimestamp(v["start"], timezone.utc).isoformat()}
                     for v in versions],
    }
    (OUT / "perimeters.json").write_text(json.dumps(out, indent=1), encoding="utf-8")
    print(f"perimeters.bin {cols}x{rows}x{layers} layers ({data.nbytes / 1e6:.1f} MB), "
          f"{len(versions)} versions")


if __name__ == "__main__":
    main()
