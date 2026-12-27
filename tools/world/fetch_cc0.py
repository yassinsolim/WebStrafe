"""CC0 scans and materials from Poly Haven (https://polyhaven.com, all CC0) for the map builders.

  python tools/world/fetch_cc0.py <cache dir> [slug ...]

without slugs it fetches everything below. files that exist are kept, so an interrupted
run just goes on. layout:
  models/<slug>/<slug>.gltf, .bin, textures/*   the 1k gltf of tools/world/build_props.py
  tex/<slug>/{d,n,r,a}.jpg                      1k diffuse, opengl normal, roughness, ao
  api_<slug>.json                               the file list it was fetched from

the gltf files only have jpg textures, so the cutout maps of the foliage come separately and sit
next to them as textures/*_alpha_1k.png.
"""

import json
import sys

from geodata import fetch, fetch_all

MODELS = """
fir_tree_01 fir_sapling_medium tree_small_02 island_tree_01 island_tree_02 searsia_lucida
othonna_cerarioides shrub_03 wild_rooibos_bush potted_plant_01 potted_plant_02
grass_medium_01 weed_plant_02
boulder_01 namaqualand_boulder_03 namaqualand_boulder_05 namaqualand_cliff_02
mountainside rock_moss_set_01 rock_moss_set_02
namaqualand_rocks_01 namaqualand_stones_01
large_castle_door large_iron_gate wine_barrel_01 wooden_crate_01
planter_box_01 planter_pot_clay antique_ceramic_vase_01
gothic_statue painted_wooden_bench wooden_lantern_01
""".split()

TEXTURES = """
castle_wall_slates cobblestone_floor_01 large_floor_tiles_02 large_sandstone_blocks_01 rock_face_03 rock_tile_floor
rock_wall_11 rocks_ground_01 rocky_trail roof_09 roof_slates_03 rough_plaster_broken sandstone_blocks_05 withered_grass
""".split()

MAPS = {"d": "Diffuse", "n": "nor_gl", "r": "Rough", "a": "AO"}


def model_files(files, folder, slug):
    gltf = files["gltf"]["1k"]["gltf"]
    yield gltf["url"], f"{folder}/{slug}.gltf"
    for name, item in gltf["include"].items():
        yield item["url"], f"{folder}/{name}"
    for key, sizes in files.items():
        if "alpha" in key.lower():
            url = sizes["1k"]["png"]["url"]
            yield url, f"{folder}/textures/{url.rsplit('/', 1)[1]}"


def main(cache, slugs):
    unknown = set(slugs) - set(MODELS) - set(TEXTURES)
    if unknown:
        sys.exit(f"not in the list: {' '.join(sorted(unknown))}")
    slugs = slugs or MODELS + TEXTURES
    lists = fetch_all([(f"https://api.polyhaven.com/files/{slug}", f"{cache}/api_{slug}.json") for slug in slugs])
    jobs = []
    for slug, path in zip(slugs, lists):
        with open(path, encoding="utf8") as handle:
            files = json.load(handle)
        if slug in MODELS:
            jobs += model_files(files, f"{cache}/models/{slug}", slug)
        else:
            jobs += [(files[key]["1k"]["jpg"]["url"], f"{cache}/tex/{slug}/{name}.jpg") for name, key in MAPS.items()]
    fetch_all(jobs)
    print(f"{len(slugs)} assets, {len(jobs)} files in {cache}")


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2:])
