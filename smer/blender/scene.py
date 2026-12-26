"""Postaví scénu a uloží ji. Spuštění: blender -b -P scene.py -- <výstup.blend> [pokoj|postavy]"""
import sys, os, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import *
import room, things, people


def lights():
    """19:42, prší. Studené město za oknem, teplé lampy uvnitř. Výkony jsou ve wattech Blenderu."""
    x0, x1, z0, z1 = room.WIN; N = room.NORTH; xm = (x0 + x1) / 2; V = room.V
    light('AREA', (xm, N + 0.6, (z0 + z1) / 2 + 0.3), 380, '#7ba6e8', target=(xm, 1.4, 0.0), size=3.0, size_y=2.0, name='obloha')
    light('SPOT', (1.6, N + 4.6, 5.6), 5000, '#8db8ff', target=(3.3, 2.7, 0.0), size=0.12, spot=34, blend=0.4, name='paprsky')
    nx, ny = V['nocni_stolek']['x'], V['nocni_stolek']['y']
    light('POINT', (nx - 0.04, ny + 0.08, 0.80), 100, '#ffb468', size=0.06, name='lampička')
    light('AREA', (1.62, N - 0.18, 1.585), 46, '#ffca8c', target=(1.62, N - 0.26, 0), size=0.86, size_y=0.03, name='linka')
    for u, n_, p in ((0.75, -0.95, 300), (1.9, -0.9, 120)): light('POINT', room.on_wall(u, n_, 2.45), p, '#ffcc92', size=0.09, name='chodba')
    lx, ly = V['stul']['x'] + V['stul']['sirka'] / 2 - 0.16, V['stul']['y'] + 0.2
    light('SPOT', (lx - 0.28, ly - 0.24, 1.18), 48, '#ffd6a4', target=(lx - 0.42, ly - 0.36, 0.7), size=0.04, spot=125, blend=0.7, name='stolní lampa')
    mx, my = V['monitor']['x'], V['monitor']['y']
    light('AREA', (mx - 0.02, my - 0.05, 1.1), 13, '#7fd4ff', target=(mx - 0.35, my - 1.2, 1.12), size=0.7, size_y=0.38, name='monitor')
    light('POINT', (0.36, 2.0, 1.6), 34, '#ffc67c', size=0.35, name='světýlka')
    # Zbytek bytu za kamerou: slabé teplé světlo, aby stíny zůstaly čitelné.
    light('AREA', (3.4, -1.4, 2.9), 270, '#ffd4a6', target=(2.9, 2.6, 0.4), size=2.6, name='pokoj')
    light('POINT', (5.7, 0.2, 1.6), 120, '#ffc286', size=0.16, name='stojací lampa')
    for o in bpy.data.objects:
        if o.type == 'LIGHT': o.visible_camera = False; o.visible_glossy = o.name.split('.')[0] in ('lampička', 'linka', 'monitor', 'chodba')
    w = bpy.data.worlds.get('svět') or bpy.data.worlds.new('svět'); bpy.context.scene.world = w; w.use_nodes = True
    bg = w.node_tree.nodes['Background']; bg.inputs['Color'].default_value = (0.05, 0.095, 0.17, 1); bg.inputs['Strength'].default_value = 0.45


def ceiling():
    """Strop drží světlo uvnitř. Kamera ho nevidí a do prohlížeče se nevyváží."""
    R = room
    o = box((R.D1.x - R.WEST - R.RUN + 0.3, R.NORTH - R.SOUTH + 0.2, 0.04), ((R.D1.x + R.WEST + R.RUN + 0.2) / 2, (R.NORTH + R.SOUTH) / 2, R.TOP + 0.33), material('strop', color='#b8ac98', rough=0.9), bevel=0, name='strop', bake='none')
    o['role'] = 'pomocné'; o.visible_camera = False
    for g in bpy.data.objects:
        if g.get('role') == 'sklo': g.visible_shadow = g.visible_diffuse = False


def camera(name='kamera', target=None, azimuth=None, pitch=31, dist=8.6, lens=35):
    k = room.S['kamera']
    data = bpy.data.cameras.new(name); data.lens = lens if azimuth is not None else k['ohnisko']; data.sensor_width = 36
    cam = bpy.data.objects.new(name, data); bpy.context.scene.collection.objects.link(cam)
    if azimuth is None: cam.location = k['poloha']; target = k['cil']
    else:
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
    # Pokoj a postavy jdou stavět zvlášť: látky v pokoji se počítají minuty a při ladění postav se nemění.
    A = sys.argv[sys.argv.index('--') + 1:]; out = A[0]; part = A[1] if len(A) > 1 else 'vše'; shell = out.replace('.blend', '-pokoj.blend')
    t = time.time(); M = {}
    if part in ('vše', 'pokoj'):
        reset(); setup()
        M = room.build(); print('byt', round(time.time() - t, 1), flush=True)
        things.build(M); print('věci', round(time.time() - t, 1), flush=True)
        bpy.ops.wm.save_as_mainfile(filepath=shell, compress=False)
    else: bpy.ops.wm.open_mainfile(filepath=shell)
    if part in ('vše', 'postavy'):
        setup(); people.cast(M); print('postavy', round(time.time() - t, 1), flush=True)
        ceiling(); lights(); camera()
        bpy.ops.wm.save_as_mainfile(filepath=out, compress=False)
    print('hotovo', len(bpy.data.objects), 'objektů', sum(len(o.data.polygons) for o in bpy.data.objects if o.type == 'MESH'), 'ploch', round(time.time() - t, 1))
