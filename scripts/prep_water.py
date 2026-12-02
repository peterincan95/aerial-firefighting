"""
Water mask for both terrain levels, so the shader can colour and light the ocean, lakes and
reservoirs on their own.

Run after prep_terrain.py, with the ArcGIS Pro Python:
  "C:/Program Files/ArcGIS/Pro/bin/Python/envs/arcgispro-py3/python.exe" scripts/prep_water.py

Inputs (data/):
  water_mask.json                ocean / coastal water polygons, Esri JSON in WGS84
  InlandWater/Water_Clip.shp     OpenStreetMap water polygons (WGS84) with an fclass. Only open
                                 water is kept (INLAND_CLASSES, so no wetlands), and only pieces
                                 of at least INLAND_MIN_AREA, so swimming pools and ponds don't
                                 speckle the terrain

Each level's mask is rasterised on the same node-registered grid as its normal / AO maps (so the
shader reads it with the same uv), SUPERSAMPLE× finer and averaged down for smooth coastlines.

Outputs (public/data/):
  water_wide.png, water_narrow.png   8-bit coverage (255 = water)
  terrain.json / meta.json           gain a "water" file name per level
"""

import json
from pathlib import Path

import numpy as np
from osgeo import gdal, ogr, osr

gdal.UseExceptions()
ogr.UseExceptions()

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
OUT = ROOT / "public" / "data"
SUPERSAMPLE = 3
INLAND_CLASSES = {"water", "reservoir", "riverbank", "dock"}
INLAND_MIN_AREA = 5000      # m²


def rasterise(vectors, level):
    b = level["bounds"]
    cols, rows = level["mapCols"], level["mapRows"]
    px = (b["x1"] - b["x0"]) / (cols - 1)
    py = (b["y1"] - b["y0"]) / (rows - 1)
    s = SUPERSAMPLE
    ds = gdal.GetDriverByName("MEM").Create("", cols * s, rows * s, 1, gdal.GDT_Byte)
    # node-registered map grid: texel centres on the grid nodes
    ds.SetGeoTransform((b["x0"] - px / 2, px / s, 0, b["y1"] + py / 2, 0, -py / s))
    srs = osr.SpatialReference()
    srs.ImportFromEPSG(26911)
    ds.SetProjection(srs.ExportToWkt())
    for v in vectors:
        gdal.Rasterize(ds, v, burnValues=[1])
    hi = ds.GetRasterBand(1).ReadAsArray().astype(np.float32)
    lo = hi.reshape(rows, s, cols, s).mean(axis=(1, 3))
    return np.round(lo * 255).astype(np.uint8)


def inland_water():
    """Open inland water in the terrain CRS, as an in-memory GDAL vector dataset."""
    src = ogr.Open(str(DATA / "InlandWater" / "Water_Clip.shp"))
    layer = src.GetLayer()
    utm = osr.SpatialReference()
    utm.ImportFromEPSG(26911)
    utm.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    wgs = layer.GetSpatialRef().Clone()
    wgs.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    to_utm = osr.CoordinateTransformation(wgs, utm)

    out = gdal.GetDriverByName("MEM").Create("", 0, 0, 0, gdal.GDT_Unknown)
    dst = out.CreateLayer("inland", utm, ogr.wkbMultiPolygon)
    kept = skipped = 0
    for f in layer:
        if f.GetField("fclass") not in INLAND_CLASSES:
            continue
        g = f.GetGeometryRef().Clone()
        g.Transform(to_utm)
        g = g.MakeValid()
        if g.GetArea() < INLAND_MIN_AREA:
            skipped += 1
            continue
        nf = ogr.Feature(dst.GetLayerDefn())
        nf.SetGeometry(g)
        dst.CreateFeature(nf)
        kept += 1
    print(f"inland water: {kept} polygons kept, {skipped} smaller than {INLAND_MIN_AREA} m2 left out")
    return out


def save_png(arr, path):
    rows, cols = arr.shape
    mem = gdal.GetDriverByName("MEM").Create("", cols, rows, 1, gdal.GDT_Byte)
    mem.GetRasterBand(1).WriteArray(arr)
    gdal.GetDriverByName("PNG").CreateCopy(str(path), mem, options=["ZLEVEL=9"])
    Path(str(path) + ".aux.xml").unlink(missing_ok=True)


def main():
    terrain = json.loads((OUT / "terrain.json").read_text(encoding="utf-8"))
    # Reproject the polygons once, into the terrain CRS
    vector = gdal.VectorTranslate("/vsimem/water.gpkg", str(DATA / "water_mask.json"),
                                  format="GPKG", dstSRS="EPSG:26911", makeValid=True)
    vector.FlushCache()
    inland = inland_water()
    for name in ("wide", "narrow"):
        mask = rasterise([vector, inland], terrain[name])
        file = f"water_{name}.png"
        save_png(mask, OUT / file)
        terrain[name]["water"] = file
        print(f"{name}: {mask.shape[1]}x{mask.shape[0]}, {np.mean(mask) / 2.55:.1f}% water")
    vector = inland = None
    gdal.Unlink("/vsimem/water.gpkg")

    (OUT / "terrain.json").write_text(json.dumps(terrain, indent=2), encoding="utf-8")
    meta_path = OUT / "meta.json"
    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    meta["terrain"] = terrain
    meta_path.write_text(json.dumps(meta, indent=1, ensure_ascii=False), encoding="utf-8")
    print("terrain.json / meta.json updated")


if __name__ == "__main__":
    main()
