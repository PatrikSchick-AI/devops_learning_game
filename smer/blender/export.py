"""Vyveze scénu s připravenými atlasy do Godotu: blender -b byt-lm.blend -P export.py -- <složka podklady>

Povrchy se nepřevádějí přes glTF, ten by zahodil násobení barev i sílu normál. Popis povrchů jde zvlášť do povrchy.json
a hra si z něj složí vlastní materiály. Osy: Blender (x, y, z) = Godot (x, z, -y)."""
import sys, os, json, shutil
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import *
import room

OUT = sys.argv[sys.argv.index('--') + 1]
G = lambda v: [round(v[0], 4), round(v[2], 4), round(-v[1], 4)]

# Postavy vyváží ziva.py, jejich složka se tady nemaže.
for f in os.listdir(OUT) if os.path.isdir(OUT) else []:
    if f != 'postavy': shutil.rmtree(p) if os.path.isdir(p := os.path.join(OUT, f)) else os.remove(p)
S = Surfaces(OUT, 'res://podklady', bare=('gen', 'textures'))
lamps = []
for o in bpy.data.objects:
    if o.type != 'LIGHT': continue
    fwd = o.matrix_world.to_quaternion() @ Vector((0, 0, -1)); l = o.data
    lamps.append({'jmeno': o.name.split('.')[0], 'druh': l.type, 'misto': G(o.matrix_world.translation), 'smer': G(fwd), 'barva': [round(x, 4) for x in l.color], 'vykon': l.energy, 'uhel': round(math.degrees(l.spot_size), 1) if l.type == 'SPOT' else 0})
for o in bpy.data.objects:
    if o.type == 'MESH': o.name = o.data.name = o.name.split('.')[0]
for o in list(bpy.data.objects):
    if o.type != 'MESH' or o.get('role') == 'pomocné' or o.name == 'sklo': bpy.data.objects.remove(o); continue
    for a in ('hustota', 'plan'):
        if a in o.data.attributes: o.data.attributes.remove(o.data.attributes[a])
    if o.data.color_attributes: o.data.color_attributes.active_color_index = 0
names = {m.name for o in bpy.data.objects for m in o.data.materials if m}
surfaces = {}
for i, name in enumerate(sorted(names)):
    m = bpy.data.materials[name]; n = m.node_tree and m.node_tree.nodes.get('PEČENÍ')
    if n: m.node_tree.nodes.remove(n)
    key = f'p{i:03d}'; surfaces[key] = S.surface(m)
    if not m.use_backface_culling: surfaces[key]['dvojite'] = True
    m.node_tree.nodes.clear(); m.name = key
hinge = {'misto': G(bpy.data.objects['dveře']['pant']), 'uhel': room.R['dvere']['otevreno']}
json.dump({'povrchy': surfaces, 'svetla': lamps, 'pant': hinge}, open(os.path.join(OUT, 'povrchy.json'), 'w'), ensure_ascii=False, indent=1)

path = os.path.join(OUT, 'byt.glb')
props = {p.identifier for p in bpy.ops.export_scene.gltf.get_rna_type().properties}
want = dict(export_format='GLB', export_image_format='NONE', export_materials='EXPORT', export_yup=True, export_apply=False, export_animations=False, export_skins=False,
            export_morph=False, export_lights=False, export_cameras=False, export_tangents=False, export_vertex_color='NAME', export_vertex_color_name='Color', export_all_vertex_colors=False, export_extras=False)
bpy.ops.export_scene.gltf(filepath=path, **{k: v for k, v in want.items() if k in props})
open(path + '.import', 'w').write('''[remap]

importer="scene"
importer_version=1
type="PackedScene"

[deps]

source_file="res://podklady/byt.glb"

[params]

nodes/root_type="Node3D"
nodes/apply_root_scale=true
meshes/ensure_tangents=true
meshes/generate_lods=false
meshes/create_shadow_meshes=true
meshes/light_baking=0
meshes/force_disable_compression=true
animation/import=false
''')


def podklad(f, kind, cls, params):
    """Zapíše k souboru v podkladech, jak ho má Godot naimportovat."""
    open(os.path.join(OUT, f + '.import'), 'w').write(f'''[remap]

importer="{kind}"
type="{cls}"

[deps]

source_file="res://podklady/{f}"

[params]

{params}
''')


for f in sorted(os.listdir(os.path.join(DATA, 'svetlo'))):
    if f == 'objem.json': shutil.copyfile(os.path.join(DATA, 'svetlo', f), os.path.join(OUT, f))
    if not f.endswith('.exr'): continue
    shutil.copyfile(os.path.join(DATA, 'svetlo', f), os.path.join(OUT, f))
    if f == 'objem.exr':
        # Bez komprese: ta by smíchala sousední řezy textury.
        depth = 2 * json.load(open(os.path.join(DATA, 'svetlo', 'objem.json')))['pocet'][1]; kind, cls = '3d_texture', 'CompressedTexture3D'
        params = f'compress/mode=3\nmipmaps/generate=false\nslices/horizontal=1\nslices/vertical={depth}'
    else: kind, cls = 'texture', 'CompressedTexture2D'; params = 'compress/mode=2\ncompress/high_quality=true\ncompress/hdr_compression=1\nmipmaps/generate=false\ndetect_3d/compress_to=0'
    podklad(f, kind, cls, params)
# Masky opotřebení z opotrebeni.py. Všechny čtyři kanály jsou čísla, průhlednost do nich při importu nesmí sáhnout.
worn = os.path.join(DATA, 'opotrebeni')
for f in sorted(os.listdir(worn)) if os.path.isdir(worn) else []:
    if not f.endswith('.png'): continue
    shutil.copyfile(os.path.join(worn, f), os.path.join(OUT, f))
    podklad(f, 'texture', 'CompressedTexture2D', f'compress/mode=2\ncompress/high_quality=true\nmipmaps/generate={"true" if f == "kresba.png" else "false"}\nprocess/fix_alpha_border=false\ndetect_3d/compress_to=0')
print('vlastnosti vynechané', set(want) - props)
print('vyvezeno', sum(os.path.getsize(os.path.join(d, f)) for d, _, fs in os.walk(OUT) for f in fs) // 2**20, 'MB,', len(surfaces), 'povrchů,', len(S.used), 'textur')
