"""Vyveze scénu s připravenými atlasy do Godotu: blender -b byt-lm.blend -P export.py -- <složka podklady>

Povrchy se nepřevádějí přes glTF, ten by zahodil násobení barev i sílu normál. Popis povrchů jde zvlášť do povrchy.json
a hra si z něj složí vlastní materiály. Osy: Blender (x, y, z) = Godot (x, z, -y)."""
import sys, os, json, shutil, re, unicodedata
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import *
import room

OUT = sys.argv[sys.argv.index('--') + 1]
TEXDIR = os.path.join(OUT, 'textury')
used, unknown = {}, []
G = lambda v: [round(v[0], 4), round(v[2], 4), round(-v[1], 4)]


def slug(s):
    s = unicodedata.normalize('NFKD', s).encode('ascii', 'ignore').decode().lower()
    return re.sub(r'[^a-z0-9]+', '_', s).strip('_')


def texture(img, kind):
    """Zkopíruje obrázek pod čitelným jménem. Pro každý druh použití zvlášť, protože se jinak komprimuje."""
    src = bpy.path.abspath(img.filepath_raw or img.filepath)
    key = (src or img.name, kind)
    if key in used: return used[key]
    ext = os.path.splitext(src)[1].lower() or '.png'; parent = os.path.basename(os.path.dirname(src))
    base = slug((parent + '_' if parent not in ('gen', 'textures') else '') + os.path.splitext(os.path.basename(src))[0])[:60] + '_' + kind
    name = base + ext; k = 1
    while name in used.values(): k += 1; name = f'{base}{k}{ext}'
    dst = os.path.join(TEXDIR, name)
    if img.packed_file: open(dst, 'wb').write(img.packed_file.data)
    else: shutil.copyfile(src, dst)
    # Nastavení importu: 3D textury potřebují mipmapy a kompresi pro grafiku, normály svůj formát.
    open(dst + '.import', 'w').write(f'''[remap]

importer="texture"
type="CompressedTexture2D"

[deps]

source_file="res://podklady/textury/{name}"

[params]

compress/mode=2
compress/high_quality={"true" if kind == "barva" else "false"}
compress/normal_map={1 if kind == "normala" else 2}
mipmaps/generate=true
detect_3d/compress_to=0
''')
    used[key] = name
    return name


def follow(sock, d):
    """Projde uzly před vstupem a vrátí obrázek, kanál, násobek a použití barvy vrcholů."""
    if not sock.is_linked: return
    link = sock.links[0]; n, out = link.from_node, link.from_socket.name
    if n.type == 'TEX_IMAGE': d['img'] = n.image; d.setdefault('kanal', 'A' if out == 'Alpha' else None); return
    if n.type == 'VERTEX_COLOR': d['vrcholy'] = True; return
    if n.type == 'SEPARATE_COLOR': d['kanal'] = out[0]; return follow(n.inputs[0], d)
    if n.type == 'NORMAL_MAP': d['sila'] = n.inputs['Strength'].default_value; return follow(n.inputs['Color'], d)
    if n.type == 'MATH':
        for i in n.inputs[:2]:
            if i.is_linked: follow(i, d)
            elif n.operation == 'MULTIPLY': d['krat'] = d.get('krat', 1) * i.default_value
        return
    if n.type == 'MIX' and n.blend_type == 'MULTIPLY':
        for i in (n.inputs[6], n.inputs[7]):
            if i.is_linked: follow(i, d)
            else: d['odstin'] = [a * b for a, b in zip(d.get('odstin', (1, 1, 1)), i.default_value[:3])]
        return
    unknown.append(n.type)


def surface(m):
    b = next((n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None) if m.node_tree else None
    if not b: return {'barva': [0.5, 0.5, 0.5]}
    I = b.inputs; r = {}
    d = {}; follow(I['Base Color'], d)
    if d.get('img'): r['t_barva'] = texture(d['img'], 'barva')
    r['barva'] = [round(x, 4) for x in (d.get('odstin', (1, 1, 1)) if I['Base Color'].is_linked else I['Base Color'].default_value[:3])]
    if d.get('vrcholy'): r['vrcholy'] = True
    d = {}; follow(I['Normal'], d)
    if d.get('img'): r['t_normala'] = texture(d['img'], 'normala'); r['sila_normaly'] = round(d.get('sila', 1), 3)
    for key, name in (('drsnost', 'Roughness'), ('kov', 'Metallic')):
        d = {}; follow(I[name], d)
        if d.get('img'): r['t_arm'] = texture(d['img'], 'arm'); r[key + '_kanal'] = 'RGB'.index(d['kanal']); r[key] = round(d.get('krat', 1), 4)
        else: r[key] = round(I[name].default_value, 4)
    d = {}; follow(I['Alpha'], d)
    if d.get('img'): r['vyrez'] = True; r['t_alfa'] = texture(d['img'], 'barva')
    elif I['Alpha'].default_value < 1: r['alfa'] = round(I['Alpha'].default_value, 3)
    power = I['Emission Strength'].default_value
    if power > 0 and (I['Emission Color'].is_linked or sum(I['Emission Color'].default_value[:3]) > 0):
        r['svit'] = round(power, 3); d = {}; follow(I['Emission Color'], d)
        if d.get('img'): r['t_svit'] = texture(d['img'], 'barva')
        r['svit_barva'] = [round(x, 4) for x in ((1, 1, 1) if d.get('img') else I['Emission Color'].default_value[:3])]
    for key, name in (('lak', 'Coat Weight'), ('chmyri', 'Sheen Weight'), ('pruhlednost', 'Transmission Weight'), ('kuze', 'Subsurface Weight')):
        if I[name].default_value > 0: r[key] = round(I[name].default_value, 3)
    if not m.use_backface_culling: r['dvojite'] = True
    return r


# Postavy vyváží ziva.py, jejich složka se tady nemaže.
for f in os.listdir(OUT) if os.path.isdir(OUT) else []:
    if f != 'postavy': shutil.rmtree(p) if os.path.isdir(p := os.path.join(OUT, f)) else os.remove(p)
os.makedirs(TEXDIR)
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
    key = f'p{i:03d}'; surfaces[key] = {'nazev': name, **surface(m)}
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
for f in sorted(os.listdir(os.path.join(DATA, 'svetlo'))):
    if f == 'objem.json': shutil.copyfile(os.path.join(DATA, 'svetlo', f), os.path.join(OUT, f))
    if not f.endswith('.exr'): continue
    shutil.copyfile(os.path.join(DATA, 'svetlo', f), os.path.join(OUT, f))
    if f == 'objem.exr':
        # Bez komprese: ta by smíchala sousední řezy textury.
        depth = 2 * json.load(open(os.path.join(DATA, 'svetlo', 'objem.json')))['pocet'][1]; kind, cls = '3d_texture', 'CompressedTexture3D'
        params = f'compress/mode=3\nmipmaps/generate=false\nslices/horizontal=1\nslices/vertical={depth}'
    else: kind, cls = 'texture', 'CompressedTexture2D'; params = 'compress/mode=2\ncompress/high_quality=true\ncompress/hdr_compression=1\nmipmaps/generate=false\ndetect_3d/compress_to=0'
    open(os.path.join(OUT, f + '.import'), 'w').write(f'''[remap]

importer="{kind}"
type="{cls}"

[deps]

source_file="res://podklady/{f}"

[params]

{params}
''')
print('vlastnosti vynechané', set(want) - props, 'neznámé uzly', set(unknown))
print('vyvezeno', sum(os.path.getsize(os.path.join(d, f)) for d, _, fs in os.walk(OUT) for f in fs) // 2**20, 'MB,', len(surfaces), 'povrchů,', len(used), 'textur')
