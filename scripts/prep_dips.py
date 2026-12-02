"""
Dip sites: where helicopters filled up with water during the fire.

Run after prep_terrain.py, with the ArcGIS Pro Python:
  "C:/Program Files/ArcGIS/Pro/bin/Python/envs/arcgispro-py3/python.exe" scripts/prep_dips.py

Input (data/):
  dip_points.geojson   incident map points (WGS84). The file holds several versions of each
                       site; points with FeatureCategory "Dip Site" are kept once per location.

Output (public/data/):
  dips.json   [{name, x, z}] in world space (origin at the wide box centre, +x east, -z north,
              metres). The name isn't shown in the app; it's kept to make the file readable.
"""

import json
from pathlib import Path

from pyproj import Transformer

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
OUT = ROOT / "public" / "data"
SAME_SITE = 50        # m — versions of a site closer than this are one site


def main():
    terrain = json.loads((OUT / "terrain.json").read_text(encoding="utf-8"))
    cx, cy = terrain["origin"]["easting"], terrain["origin"]["northing"]
    to_utm = Transformer.from_crs("EPSG:4326", terrain["crs"], always_xy=True)

    sites = []
    gj = json.loads((DATA / "dip_points.geojson").read_text(encoding="utf-8"))
    for f in gj["features"]:
        p = f["properties"]
        if p.get("FeatureCategory") != "Dip Site":
            continue
        e, n = to_utm.transform(*f["geometry"]["coordinates"][:2])
        x, z = round(e - cx, 1), round(-(n - cy), 1)
        if any((s["x"] - x) ** 2 + (s["z"] - z) ** 2 < SAME_SITE ** 2 for s in sites):
            continue
        sites.append({"name": p.get("Label") or "", "x": x, "z": z})

    (OUT / "dips.json").write_text(json.dumps(sites, separators=(",", ":")), encoding="utf-8")
    print(f"dips.json: {len(sites)} sites: {', '.join(s['name'] for s in sites)}")


if __name__ == "__main__":
    main()
