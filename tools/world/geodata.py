"""Real terrain for the flagship maps: survey heights and aerial photos, resampled to the warped
grid that tools/blender/maps/terrainlib.py builds its mesh from.

  python tools/world/geodata.py surf_cascade|aim_ochrecut|detail [cache dir]

needs numpy, scipy and pillow. writes tools/blender/maps/terrain/<map>.npz (axes, heights) and
<map>_{albedo,relief}.webp. the grid is fine around the course and gets coarser away from it, and
both textures use the same grid as their uv, so near ground gets most of the texels.

albedo is the aerial photo with its own sunlight divided out. relief holds the world normal of the
full resolution survey (x, y in r and g) and how rocky the ground is in b.

sources (credited in src/credits.ts):
  swisstopo swissALTI3D 2 m and SWISSIMAGE, https://www.swisstopo.admin.ch/en/geodata (OGD)
  IGN RGE ALTI and BD ORTHO, https://geoservices.ign.fr (Licence Ouverte 2.0)
  Terrain Tiles (Mapzen, Terrarium), https://registry.opendata.aws/terrain-tiles/
"""

import concurrent.futures
import json
import math
import os
import re
import sys
import tempfile
import urllib.request

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, map_coordinates, minimum_filter, zoom

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "blender", "maps", "terrain")
Image.MAX_IMAGE_PIXELS = None


def fetch(url, path):
    if not os.path.exists(path):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        request = urllib.request.Request(url, headers={"User-Agent": "webstrafe-map-tools"})
        with urllib.request.urlopen(request, timeout=180) as reply:
            data = reply.read()
        with open(path + ".part", "wb") as out:
            out.write(data)
        os.replace(path + ".part", path)
    return path


def fetch_all(jobs):
    with concurrent.futures.ThreadPoolExecutor(10) as pool:
        return list(pool.map(lambda job: fetch(*job), jobs))


# ---------------------------------------------------------------------------
# rasters. a level is an array whose row 0 is its north edge, in projected metres


class Raster:
    def __init__(self, data, west, north, step):
        self.data, self.west, self.north, self.step = data.astype(np.float32), west, north, step

    def sample(self, e, n):
        """values and how far inside the raster each point is, 0 at the edge to 1"""
        col, row = (e - self.west) / self.step - 0.5, (self.north - n) / self.step - 0.5
        h, w = self.data.shape[:2]
        bands = self.data[..., None] if self.data.ndim == 2 else self.data
        out = np.stack([map_coordinates(bands[..., k], [row, col], order=1, mode="nearest") for k in range(bands.shape[2])], -1)
        edge = np.minimum(np.minimum(col, w - 1 - col) / w, np.minimum(row, h - 1 - row) / h)
        return out[..., 0] if self.data.ndim == 2 else out, np.clip(edge / 0.06, 0.0, 1.0)


def layered(levels, e, n):
    """finest level first, each fades into the next one at its edge"""
    value, _ = levels[-1].sample(e, n)
    for level in reversed(levels[:-1]):
        fine, inside = level.sample(e, n)
        inside = inside * inside * (3 - 2 * inside)
        value = value + (fine - value) * (inside if fine.ndim == inside.ndim else inside[..., None])
    return value


def box(centre, half):
    return centre[0] - half, centre[1] - half, centre[0] + half, centre[1] + half


def swiss_heights(cache, centre, half):
    west, south, east, north = (int(v // 1000) for v in box(centre, half))
    items, url = [], "https://data.geo.admin.ch/api/stac/v0.9/collections/ch.swisstopo.swissalti3d/items?limit=100&bbox="
    corners = [lv95_to_wgs84(e * 1000.0, n * 1000.0) for e in (west, east + 1) for n in (south, north + 1)]
    url += ",".join(f"{v:.5f}" for v in (min(c[1] for c in corners), min(c[0] for c in corners),
                                        max(c[1] for c in corners), max(c[0] for c in corners)))
    while url:
        with urllib.request.urlopen(url, timeout=60) as reply:
            page = json.load(reply)
        items += page["features"]
        url = next((link["href"] for link in page["links"] if link["rel"] == "next"), None)
    newest = {}
    for item in items:
        for name, asset in item["assets"].items():
            m = re.match(r".*_(\d{4})_(\d{4})-(\d{4})_2_2056.*\.tif$", name)
            if m and newest.get((int(m[2]), int(m[3])), ("",))[0] < m[1]:
                newest[int(m[2]), int(m[3])] = (m[1], asset["href"])
    tiles = [(e, n) for e in range(west, east + 1) for n in range(south, north + 1)]
    paths = fetch_all([(newest[t][1], f"{cache}/swiss/alti_{t[0]}_{t[1]}.tif") for t in tiles])
    data = np.zeros(((north - south + 1) * 500, (east - west + 1) * 500), np.float32)
    for (e, n), path in zip(tiles, paths):
        r, c = (north - n) * 500, (e - west) * 500
        data[r:r + 500, c:c + 500] = np.asarray(Image.open(path))
    return Raster(data, west * 1000.0, (north + 1) * 1000.0, 2.0)


def lv95_to_wgs84(e, n):
    y, x = (e - 2600000) / 1e6, (n - 1200000) / 1e6
    lon = 2.6779094 + 4.728982 * y + 0.791484 * y * x + 0.1306 * y * x * x - 0.0436 * y**3
    lat = 16.9023892 + 3.238272 * x - 0.270978 * y * y - 0.002528 * x * x - 0.0447 * y * y * x - 0.0140 * x**3
    return lat * 100 / 36, lon * 100 / 36


def terrarium(cache, centre, half, zoom, to_wgs84):
    """web mercator height tiles, resampled to the projected grid"""
    step = 156543.034 * math.cos(math.radians(to_wgs84(*centre)[0])) / 2**zoom
    size = int(2 * half / step)
    west, north = centre[0] - half, centre[1] + half
    e, n = np.meshgrid(west + (np.arange(size) + 0.5) * step, north - (np.arange(size) + 0.5) * step)
    lat, lon = to_wgs84(e, n)
    scale = 256 * 2**zoom
    px = (lon + 180) / 360 * scale
    py = (1 - np.arcsinh(np.tan(np.radians(lat))) / math.pi) / 2 * scale
    x0, x1, y0, y1 = (int(v // 256) for v in (px.min(), px.max() + 1, py.min(), py.max() + 1))
    tiles = [(x, y) for y in range(y0, y1 + 1) for x in range(x0, x1 + 1)]
    root = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium"
    paths = fetch_all([(f"{root}/{zoom}/{x}/{y}.png", f"{cache}/dem/{zoom}_{x}_{y}.png") for x, y in tiles])
    data = np.zeros(((y1 - y0 + 1) * 256, (x1 - x0 + 1) * 256), np.float32)
    for (x, y), path in zip(tiles, paths):
        rgb = np.asarray(Image.open(path).convert("RGB")).astype(np.float32)
        r, c = (y - y0) * 256, (x - x0) * 256
        data[r:r + 256, c:c + 256] = rgb[..., 0] * 256 + rgb[..., 1] + rgb[..., 2] / 256 - 32768
    return Raster(map_coordinates(data, [py - y0 * 256 - 0.5, px - x0 * 256 - 0.5], order=1, mode="nearest"), west, north, step)


def wms_image(cache, service, layer, crs, centre, half, size):
    """an aerial photo in tiles of at most 2048 px"""
    west, south, east, north = box(centre, half)
    count = math.ceil(size / 2048)
    span, pixels = 2 * half / count, size // count
    jobs = []
    for j in range(count):
        for i in range(count):
            area = (west + i * span, north - (j + 1) * span, west + (i + 1) * span, north - j * span)
            url = (f"{service}?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS={layer}&STYLES=&CRS={crs}&FORMAT=image/jpeg"
                   f"&WIDTH={pixels}&HEIGHT={pixels}&BBOX={','.join(f'{v:.2f}' for v in area)}")
            jobs.append((url, f"{cache}/photo/{layer}_{west:.0f}_{north:.0f}_{half:.0f}_{size}_{i}_{j}.jpg"))
    paths = fetch_all(jobs)
    rows = [np.hstack([np.asarray(Image.open(paths[j * count + i]).convert("RGB")) for i in range(count)]) for j in range(count)]
    return Raster(srgb_to_linear(np.vstack(rows) / 255.0), west, north, span / pixels)


def ign_heights(cache, centre, half, size):
    west, south, east, north = box(centre, half)
    url = ("https://data.geopf.fr/wms-r/wms?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=ELEVATION.ELEVATIONGRIDCOVERAGE.HIGHRES"
           f"&STYLES=normal&CRS=EPSG:2154&FORMAT=image/x-bil;bits=32&WIDTH={size}&HEIGHT={size}&BBOX={west},{south},{east},{north}")
    path = fetch(url, f"{cache}/ign/{west:.0f}_{north:.0f}_{half:.0f}_{size}.bil")
    data = np.fromfile(path, "<f4").reshape(size, size)
    step = 2 * half / size
    # open sea has no data. the service repeats its 3 by 5 m cells, unsmoothed they light up as terraces
    return Raster(gaussian_filter(np.where(data < -50, -3.0, data), 2.4 / step), west, north, step)


# ---------------------------------------------------------------------------
# photo to albedo


def srgb_to_linear(c):
    c = np.asarray(c, np.float32)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def linear_to_srgb(c):
    c = np.clip(c, 0.0, 1.0)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def sun_visibility(height_at, e, n, z, direction, reach):
    """marches from every point towards the sun over the survey"""
    lit = np.ones(e.shape, np.float32)
    flat = math.hypot(direction[0], direction[1])
    rise = direction[2] / flat
    d = 6.0
    while d < reach:
        over = height_at(e + direction[0] / flat * d, n + direction[1] / flat * d) - (z + 1.0 + rise * d)
        lit = np.minimum(lit, 1.0 - np.clip(over / (0.02 * d + 1.0), 0.0, 1.0))
        d *= 1.09
    return lit


def blur(image, sigma):
    """gaussian blur, the wide ones on a reduced grid: at full size they take a quarter of an hour"""
    step = 2 ** max(0, int(math.log2(sigma / 10)))
    h, w = image.shape
    small = image.reshape(h // step, step, w // step, step).mean((1, 3))
    return zoom(gaussian_filter(small, sigma / step), step, order=1, mode="nearest", grid_mode=True)


def delight(photo, normal, z, e, n, height_at, land):
    """divides the photo's own sunlight out. the sun that explains the photo best is searched for,
    then what still lies in shadow takes the tone of lit ground like it and keeps its own detail"""
    luma = photo @ np.array([0.2126, 0.7152, 0.0722], np.float32)
    pick = land & (luma > 0.004)
    target = np.log(luma[pick])[::37]
    best = (-1.0, None)
    for azimuth in range(90, 300, 10):
        for elevation in range(25, 70, 5):
            a, h = math.radians(azimuth), math.radians(elevation)
            light = np.array([math.sin(a) * math.cos(h), math.cos(a) * math.cos(h), math.sin(h)], np.float32)
            facing = np.log(0.25 + np.maximum(normal[pick][::37] @ light, 0.0))
            r = float(np.corrcoef(target, facing)[0, 1])
            if r > best[0]:
                best = (r, light, azimuth, elevation)
    print(f"  photo sun: azimuth {best[2]}, elevation {best[3]}, correlation {best[0]:.2f}")
    visible = sun_visibility(height_at, e, n, z, best[1], 2500.0)
    direct = np.maximum(normal @ best[1], 0.0) * visible
    lit = smoothstep(0.12, 0.4, direct)
    albedo = photo / (0.2 + 0.8 * direct / best[1][2])[..., None]
    # shade: a blurred average of lit ground of the same steepness, times the shade's own contrast
    steep = smoothstep(0.86, 0.6, normal[..., 2])
    tone = np.zeros_like(photo)
    total = np.zeros(z.shape, np.float32)
    for kind in (steep, 1.0 - steep):
        for sigma, share in ((40, 1.0), (160, 0.05), (700, 0.002)):
            weight = kind * lit * land
            blurred = blur(weight, sigma)
            colour = np.stack([blur(albedo[..., k] * weight, sigma) for k in range(3)], -1) / np.maximum(blurred, 1e-6)[..., None]
            w = share * kind * blurred
            tone += colour * w[..., None]
            total += w
    tone /= np.maximum(total, 1e-9)[..., None]
    local = np.stack([gaussian_filter(photo[..., k], 14) for k in range(3)], -1)
    contrast = np.clip(photo / np.maximum(local, 1e-4), 0.35, 2.2)
    shade = tone * contrast ** 0.8
    return shade + (albedo - shade) * lit[..., None]


# ---------------------------------------------------------------------------
# the warped grid


def warped_axis(lo, hi, fine, growth, reach):
    """grid lines `fine` apart from lo to hi, then growing by `growth` per line out to reach"""
    middle = np.linspace(lo, hi, round((hi - lo) / fine) + 1)
    steps, step, total = [], fine, 0.0
    while total < reach:
        step *= growth
        total += step
        steps.append(total)
    steps = np.array(steps)
    return np.concatenate([lo - steps[::-1], middle, hi + steps])


def build(name, frame, s_axis, t_axis, heights, photos, shape, lake=None, texture=4096, albedo_gain=1.0, cache=None):
    """`frame` = (origin easting, northing, unit vector of +s, height of z 0 in the survey).
    `shape(s, t, z)` fits the ground to the course"""
    (e0, n0), (de, dn), datum = frame

    def world(s, t):
        return e0 + s * de - t * dn, n0 + s * dn + t * de

    def surface(s, t):
        return shape(s, t, layered(heights, *world(s, t)) - datum)

    ss, tt = np.meshgrid(s_axis, t_axis)
    z = surface(ss, tt)
    # texel centres run from the first grid line to the last
    at = (np.arange(texture) + 0.5) / texture
    s_line = np.interp(at * (len(s_axis) - 1), np.arange(len(s_axis)), s_axis)
    t_line = np.interp(at * (len(t_axis) - 1), np.arange(len(t_axis)), t_axis)
    s, t = np.meshgrid(s_line, t_line)
    fine = surface(s, t)
    ds, dt = np.gradient(s_line)[None, :], np.gradient(t_line)[:, None]
    slope_t, slope_s = np.gradient(fine)
    normal = np.dstack([-slope_s / ds, -slope_t / dt, np.ones_like(fine)])
    normal /= np.linalg.norm(normal, axis=2, keepdims=True)
    e, n = world(s, t)
    survey_normal = np.dstack([normal[..., 0] * de - normal[..., 1] * dn, normal[..., 0] * dn + normal[..., 1] * de, normal[..., 2]])
    land = fine > (lake + 0.5 if lake is not None else -1e9)
    photo = layered(photos, e, n)
    height_at = lambda ee, nn: layered(heights, ee, nn) - datum  # noqa: E731
    albedo = np.clip(delight(photo, survey_normal, fine, e, n, height_at, land) * albedo_gain, 0.0, 0.92)
    # rock: steep, or grey ground that isn't snow
    hi, lo = albedo.max(2), albedo.min(2)
    green = smoothstep(0.0, 0.25, (albedo[..., 1] - 0.5 * (albedo[..., 0] + albedo[..., 2])) / np.maximum(hi, 1e-3) * 2.5)
    rock = np.maximum(smoothstep(0.84, 0.62, normal[..., 2]), (1 - green) * smoothstep(0.97, 0.85, normal[..., 2]))
    relief = np.dstack([normal[..., 0] * 0.5 + 0.5, normal[..., 1] * 0.5 + 0.5, rock])
    print(f"  albedo mean {albedo[land].mean(0).round(3)}, brightest {np.percentile(hi[land], 99):.2f}, darkest {np.percentile(lo[land], 1):.3f}")
    os.makedirs(OUT, exist_ok=True)
    np.savez_compressed(os.path.join(OUT, f"{name}.npz"), s=s_axis.astype(np.float32), t=t_axis.astype(np.float32),
                        z=np.round(z, 2).astype(np.float32))
    # images run top down, v = 0 is the first t line
    for kind, image, quality in (("albedo", linear_to_srgb(albedo), 90), ("relief", relief, 95)):
        path = os.path.join(OUT, f"{name}_{kind}.webp")
        Image.fromarray((np.clip(image[::-1], 0, 1) * 255 + 0.5).astype(np.uint8)).save(path, quality=quality, method=5)
        print(f"  {path}: {os.path.getsize(path) / 1e6:.2f} MB")
    print(f"  grid {len(s_axis)} x {len(t_axis)}, z {z.min():.0f} to {z.max():.0f}")


def soft_min(a, b, k):
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0.0, 1.0)
    return b + (a - b) * h - k * h * (1 - h)


# ---------------------------------------------------------------------------
# the two sites


def surf_cascade(cache):
    """Oeschinensee above Kandersteg: alpine meadows over a cliff, the lake, and the north faces of
    the Doldenhorn and Bluemlisalp behind it. the course runs down the slope and out over the lake"""
    layout = json.load(open(os.path.join(HERE, "..", "blender", "maps", "layouts", "surf_cascade.json"), encoding="utf8"))
    finish = layout["finish"]["origin"]
    end = np.array([finish[0], -finish[2]])
    length = float(np.hypot(*end))
    axis = end / length
    lake = finish[1] - 76.0
    survey_lake = 1574.9
    heading = math.radians(120.0)
    origin = (2622520.0, 1150776.0)
    frame = (origin, (math.cos(heading), -math.sin(heading)), survey_lake - lake)
    # the course as points (s, t, height)
    points = []
    for p in [stage["origin"] for stage in layout["stages"]] + [finish]:
        x, y = p[0], -p[2]
        points.append((x * axis[0] + y * axis[1], -x * axis[1] + y * axis[0], p[1]))

    def shape(s, t, z):
        # the ground stays well under the course and may rise away from it
        limit = np.full(s.shape, 1e9, np.float32)
        near = (s > -400) & (s < length + 400) & (np.abs(t) < 700)
        for (s0, t0, z0), (s1, t1, z1) in zip(points, points[1:]):
            ls, lt = s1 - s0, t1 - t0
            k = np.clip(((s[near] - s0) * ls + (t[near] - t0) * lt) / (ls * ls + lt * lt), 0.0, 1.0)
            away = np.hypot(s[near] - s0 - k * ls, t[near] - t0 - k * lt)
            limit[near] = np.minimum(limit[near], z0 + (z1 - z0) * k - 46.0 + 0.9 * np.maximum(away - 45.0, 0.0))
        water = z < lake + 0.4
        out = np.where(near, soft_min(z, np.minimum(limit, 1e4), 24.0), z)
        return np.where(water, lake - 4.0, out)

    middle = (origin[0] + 400 * frame[1][0], origin[1] + 400 * frame[1][1])
    heights = [swiss_heights(cache, middle, 3600.0), terrarium(cache, middle, 14000.0, 12, lv95_to_wgs84)]
    service, layer = "https://wms.geo.admin.ch/", "ch.swisstopo.swissimage"
    photos = [wms_image(cache, service, layer, "EPSG:2056", middle, half, size)
              for half, size in ((700.0, 4096), (3600.0, 6144), (14000.0, 4096))]
    build("surf_cascade", frame, warped_axis(-140, length + 160, 6.0, 1.0165, 10500), warped_axis(-330, 330, 6.0, 1.0165, 10500),
          heights, photos, shape, lake=lake, cache=cache)


def aim_ochrecut(cache):
    """a cove of the Calanques south of Marseille: white limestone over the sea. the fortress stands
    on a terrace of the slope, its sunny side (+x, here s) to the water"""
    heading = math.radians(60.0)
    origin = (896280.0, 6237960.0)
    frame = (origin, (math.cos(heading), -math.sin(heading)), 38.0)
    sea = -38.0

    def shape(s, t, z):
        # the terrace: lower on the sea side, up against the wall on the hill side
        away = np.hypot(np.maximum(np.abs(s) - 36.0, 0.0), np.maximum(np.abs(t) - 72.0, 0.0))
        level = -3.0 + 11.0 * smoothstep(20.0, -40.0, s)
        blend = smoothstep(70.0, 0.0, away)
        return np.where(z < sea + 0.3, sea - 4.0, z) * (1 - blend) + level * blend

    heights = [ign_heights(cache, origin, half, 2000) for half in (900.0, 3600.0, 14000.0)]
    service, layer = "https://data.geopf.fr/wms-r/wms", "ORTHOIMAGERY.ORTHOPHOTOS"
    photos = [wms_image(cache, service, layer, "EPSG:2154", origin, half, size)
              for half, size in ((900.0, 4096), (3600.0, 4096), (14000.0, 4096))]
    build("aim_ochrecut", frame, warped_axis(-150, 150, 5.0, 1.018, 9000), warped_axis(-190, 190, 5.0, 1.018, 9000),
          heights, photos, shape, lake=sea, cache=cache)


def detail(cache):
    """what the ground looks like closer than the survey sees: brightness of scanned rock (r), grass (g)
    and scree (b), lit from above, evened out and centred on half so the game can multiply with it.
    reads the Poly Haven sets tools/world/fetch_cc0.py leaves in <cache>/tex"""
    layers = []
    for slug in ("rock_face_03", "withered_grass", "rocks_ground_01"):
        albedo, normal = (np.asarray(Image.open(os.path.join(cache, "tex", slug, f"{kind}.jpg")).convert("RGB").resize((1024, 1024)),
                                     np.float32) / 255 for kind in "dn")
        light = np.maximum((normal * 2 - 1) @ (0.45, 0.45, 0.77), 0.05)
        value = albedo ** 2.2 @ (0.2126, 0.7152, 0.0722) * light
        value /= gaussian_filter(value, 200, mode="wrap")
        layers.append(np.clip(value / value.mean() * 0.5, 0, 1))
    Image.fromarray((np.dstack(layers) * 255).astype(np.uint8)).save(os.path.join(OUT, "detail.webp"), quality=55, method=6)


if __name__ == "__main__":
    where = sys.argv[2] if len(sys.argv) > 2 else os.path.join(tempfile.gettempdir(), "webstrafe-geodata")
    {"surf_cascade": surf_cascade, "aim_ochrecut": aim_ochrecut, "detail": detail}[sys.argv[1]](where)
