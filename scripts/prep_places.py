"""
Place-name labels: incorporated places (cities).

Run after prep_terrain.py, with the ArcGIS Pro Python:
  "C:/Program Files/ArcGIS/Pro/bin/Python/envs/arcgispro-py3/python.exe" scripts/prep_places.py

Inputs (data/):
  incorporated_places.json   Census incorporated places (Esri JSON, EPSG:3857 polygons) with
                             population (P0010001) and an internal point (INTPTLAT / INTPTLON)
  fire_perimeter.geojson     Palisades perimeters (WGS84), to find what's near the fire

Writes candidates for two label tiers; the app shows the first N of each (CONFIG counts):
  major   the most populous places in the scene
  minor   the most populous places within MINOR_RADIUS of the fire, not already major

Output (public/data/):
  places.json   { major: [...], minor: [...] }, each [{name, x, z}] in
                world space (origin at the wide box centre, +x east, -z north, metres)
"""

import json
import re
from pathlib import Path

from pyproj import Transformer
from shapely.geometry import Point, shape
from shapely.ops import transform, unary_union

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
OUT = ROOT / "public" / "data"

MAJOR_CANDIDATES = 10
MINOR_RADIUS = 25000          # m from the fire
MINOR_CANDIDATES = 16


def place_name(raw):
    m = re.search(r"\(([^)]+)\)", raw)                 # "San Buenaventura (Ventura) city"
    if m:
        return m.group(1)
    return re.sub(r"\s+(city|town|village)$", "", raw)


def main():
    terrain = json.loads((OUT / "terrain.json").read_text(encoding="utf-8"))
    cx, cy = terrain["origin"]["easting"], terrain["origin"]["northing"]
    wide = terrain["wide"]
    from_ll = Transformer.from_crs("EPSG:4326", terrain["crs"], always_xy=True)

    def world(e, n):
        return round(e - cx, 1), round(-(n - cy), 1)

    def in_scene(e, n):
        x, z = world(e, n)
        return wide["xMin"] <= x <= wide["xMax"] and wide["zMin"] <= z <= wide["zMax"]

    # The fire: the largest piece of all perimeter versions together (leaves out small separate
    # fires mapped in the same file)
    gj = json.loads((DATA / "fire_perimeter.geojson").read_text(encoding="utf-8"))
    fire = unary_union([transform(from_ll.transform, shape(f["geometry"])).buffer(0) for f in gj["features"]])
    if fire.geom_type == "MultiPolygon":
        fire = max(fire.geoms, key=lambda g: g.area)

    # Incorporated places, by population
    places = []
    for f in json.loads((DATA / "incorporated_places.json").read_text(encoding="utf-8"))["features"]:
        a = f["attributes"]
        e, n = from_ll.transform(float(a["INTPTLON"]), float(a["INTPTLAT"]))
        if not in_scene(e, n):
            continue
        x, z = world(e, n)
        places.append({"name": place_name(a["NAME"]), "x": x, "z": z, "pop": a["P0010001"] or 0,
                       "fireDist": Point(e, n).distance(fire)})
    places.sort(key=lambda p: -p["pop"])
    major = places[:MAJOR_CANDIDATES]
    taken = {p["name"] for p in major}
    minor = [p for p in places if p["name"] not in taken and p["fireDist"] <= MINOR_RADIUS][:MINOR_CANDIDATES]


    strip = lambda rows: [{"name": r["name"], "x": r["x"], "z": r["z"]} for r in rows]
    out = {"major": strip(major), "minor": strip(minor)}
    (OUT / "places.json").write_text(json.dumps(out, separators=(",", ":")), encoding="utf-8")
    for tier, rows in out.items():
        print(f"{tier}: {', '.join(r['name'] for r in rows)}")


if __name__ == "__main__":
    main()
