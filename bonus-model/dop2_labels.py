"""DOP step 2: training and scoring labels at 1 m (never an input to the model).

  building       ALKIS buildings (official cadastre, LGB Brandenburg)
  liveable_area  ALKIS land use: residential and mixed-use areas
  park           Overture Maps / OSM land use: park, garden, recreation ground, village green
  building_site  Overture Maps / OSM land use: construction, brownfield, greenfield
  other          everything else ALKIS covers (roads, forest, fields, water, industry ...)

Pixels ALKIS does not cover (e.g. the Berlin side of the border) are left out (255).

Sources: ALKIS vereinfacht via https://ogc-api.geobasis-bb.de/alkis-vereinfacht/v1,
(c) GeoBasis-DE/LGB, dl-de/by-2-0; Overture Maps (OpenStreetMap contributors, ODbL).
Writes data_dop/labels_1m.tif.
"""
from __future__ import annotations

import numpy as np

import dop_common as D
import step2_labels as OV          # Overture helpers (query, class mapping)
import step2b_alkis as AL          # ALKIS helpers (paged download)


def to_grid_crs(geoms_lonlat):
    import shapely
    from pyproj import Transformer

    if len(geoms_lonlat) == 0:
        return np.array([], dtype=object)
    tr = Transformer.from_crs("OGC:CRS84", D.CRS, always_xy=True)

    def fn(xy):
        x, y = tr.transform(xy[:, 0], xy[:, 1])
        return np.column_stack([x, y])

    return shapely.transform(np.asarray(geoms_lonlat, dtype=object), fn)


def burn(labels, geoms, value, t):
    from rasterio.features import rasterize

    if len(geoms) == 0:
        return 0
    h, w = labels.shape
    layer = rasterize(((g, 1) for g in geoms), out_shape=(h, w), transform=t, fill=0, dtype="uint8")
    labels[layer > 0] = value
    return int((layer > 0).sum())


def main():
    import rasterio
    import shapely
    from shapely.geometry import shape

    D.ensure_dirs()
    bbox = D.lonlat_bounds()
    t, w, h = D.grid()

    print("ALKIS land use and buildings (LGB OGC API) ...", flush=True)
    nutz = AL.fetch("nutzung", bbox)
    geb = [f for f in AL.fetch("gebaeude_bauwerk", bbox) if f["properties"].get("gebnutzbez") == "Gebäude"]

    print("Overture land use (parks, building sites) ...", flush=True)
    release = OV.latest_release()
    rows = OV.query(OV.duck(), release, "base", "land_use", "class, subtype", bbox)
    parks = [b for c, s, b in rows if OV.land_use_class(c, s) == 3]
    sites = [b for c, s, b in rows if OV.land_use_class(c, s) == 2]

    def alkis_geoms(feats):
        return to_grid_crs([shape(f["geometry"]) for f in feats if f.get("geometry")])

    labels = np.full((h, w), D.NODATA, dtype=np.uint8)
    burn(labels, alkis_geoms(nutz), 0, t)                      # ALKIS covers it: starts as "other"
    live = [f for f in nutz if f["properties"].get("nutzart") in AL.LIVEABLE_NUTZART]
    n_live = burn(labels, alkis_geoms(live), 4, t)
    n_park = burn(labels, to_grid_crs(shapely.from_wkb([bytes(b) for b in parks])), 3, t)
    n_site = burn(labels, to_grid_crs(shapely.from_wkb([bytes(b) for b in sites])), 2, t)
    n_bld = burn(labels, alkis_geoms(geb), 1, t)

    with rasterio.open(D.LABELS, "w", **D.profile(1, "uint8", nodata=D.NODATA)) as dst:
        dst.write(labels, 1)
    counts = {D.CLASSES[k]: int((labels == k).sum()) for k in range(len(D.CLASSES))}
    print(f"{len(geb):,} ALKIS buildings, {len(nutz):,} ALKIS land-use areas, {len(parks):,} parks, "
          f"{len(sites):,} building sites")
    print("Pixels (1 m) per class:", counts, f"; not covered: {int((labels == D.NODATA).sum()):,}")
    D.log("labels", buildings="ALKIS gebaeude_bauwerk (gebnutzbez = Gebäude), (c) GeoBasis-DE/LGB, dl-de/by-2-0",
          liveable_area=f"ALKIS nutzung {AL.LIVEABLE_NUTZART}",
          park=f"Overture Maps {release} land_use {OV.PARK_CLASSES}",
          building_site=f"Overture Maps {release} land_use {OV.SITE_CLASSES}",
          n={"alkis_buildings": len(geb), "alkis_land_use": len(nutz), "parks": len(parks), "sites": len(sites)},
          pixels=counts, note="labels train and score the model; prediction uses the orthophotos alone")


if __name__ == "__main__":
    main()
