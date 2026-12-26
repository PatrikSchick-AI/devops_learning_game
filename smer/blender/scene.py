"""Postaví scénu a uloží ji. Spuštění: blender -b -P scene.py -- <výstup.blend>"""
import sys, os, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import *
import room, things


def lights():
    """19:42, prší. Studená obloha za oknem, teplé lampy uvnitř."""
    x0, x1, z0, z1 = room.WIN
    N = room.NORTH
    light('AREA', ((x0 + x1) / 2, N + 0.55, (z0 + z1) / 2 + 0.25), 330, '#78a4e0', target=((x0 + x1) / 2, 1.5, 0.2), size=2.6, size_y=1.8, name='obloha')
    light('SPOT', (2.2, N + 3.4, 4.5), 7500, '#86b4ff', target=(3.55, 2.6, 0.2), size=0.05, spot=30, blend=0.35, name='paprsky')
    light('POINT', (0.24, 4.26, 0.84), 85, '#ff9c4a', size=0.045, name='lampička')
    light('AREA', (0.17, 1.1, 1.425), 46, '#ffb062', target=(0.3, 1.1, 0), size=0.03, size_y=1.1, name='linka')
    light('AREA', (6.35, room.PART_Y + 0.75, 2.55), 230, '#ffb873', target=(6.3, 2.2, 0), size=0.5, name='chodba')
    light('SPOT', (3.93, 4.2, 1.28), 60, '#ffc384', target=(4.1, 3.95, 0.7), size=0.03, spot=105, blend=0.6, name='stolní lampa')
    light('AREA', (4.46, 4.2, 1.05), 15, '#86dcff', target=(4.5, 3.3, 1.1), size=0.58, size_y=0.33, name='monitor')
    # Lampa a odraz od neviditelné části bytu před kamerou, aby stíny zůstaly čitelné.
    light('AREA', (4.6, -2.0, 3.6), 300, '#ffcfa0', target=(3.9, 2.4, 0.3), size=4.2, name='pokoj')
    light('AREA', (0.4, -1.6, 1.7), 60, '#ffab63', target=(2.6, 0.8, 0.3), size=0.35, name='stojací lampa')
    for o in bpy.data.objects:
        if o.type == 'LIGHT': o.visible_camera = False; o.visible_glossy = o.name in ('lampička', 'linka', 'monitor')
    w = bpy.data.worlds.new('svět'); bpy.context.scene.world = w; w.use_nodes = True
    bg = w.node_tree.nodes['Background']; bg.inputs['Color'].default_value = (0.075, 0.13, 0.21, 1); bg.inputs['Strength'].default_value = 0.5


def camera(name='kamera', target=(4.15, 2.05, 0.82), azimuth=27, pitch=31, dist=8.6, lens=35):
    data = bpy.data.cameras.new(name); data.lens = lens; data.sensor_width = 36
    cam = bpy.data.objects.new(name, data); bpy.context.scene.collection.objects.link(cam)
    a, p = math.radians(azimuth), math.radians(pitch)
    cam.location = Vector(target) + dist * Vector((math.sin(a) * math.cos(p), -math.cos(a) * math.cos(p), math.sin(p)))
    look_at(cam, target); bpy.context.scene.camera = cam
    return cam


def setup(samples=64, size=(1280, 720)):
    s = bpy.context.scene
    s.render.engine = 'CYCLES'
    prefs = bpy.context.preferences.addons['cycles'].preferences
    prefs.compute_device_type = 'HIP'; prefs.get_devices()
    for d in prefs.devices: d.use = d.type == 'HIP' and 'Radeon' in d.name
    if hasattr(prefs, 'use_hiprt'): prefs.use_hiprt = os.environ.get('SMER_HIPRT', '0') == '1'
    s.cycles.device = 'CPU' if os.environ.get('SMER_CPU') else 'GPU'; s.cycles.samples = samples; s.cycles.use_denoising = True; s.cycles.denoiser = 'OPENIMAGEDENOISE'
    s.cycles.max_bounces = 8; s.cycles.diffuse_bounces = 5; s.cycles.sample_clamp_indirect = 6; s.cycles.caustics_reflective = s.cycles.caustics_refractive = False
    s.render.resolution_x, s.render.resolution_y = size; s.render.resolution_percentage = 100
    s.view_settings.view_transform = 'AgX'; s.view_settings.look = 'AgX - Medium High Contrast'


if __name__ == '__main__':
    out = sys.argv[sys.argv.index('--') + 1]
    t = time.time()
    reset(); setup()
    M = room.build(); print('byt', round(time.time() - t, 1), flush=True)
    things.build(M); print('věci', round(time.time() - t, 1), flush=True)
    lights(); camera()
    bpy.ops.wm.save_as_mainfile(filepath=out, compress=False)
    print('hotovo', len(bpy.data.objects), 'objektů', sum(len(o.data.polygons) for o in bpy.data.objects if o.type == 'MESH'), 'ploch', round(time.time() - t, 1))
