"""Vyveze scénu s připravenými atlasy do Godotu: blender -b byt-lm.blend -P export.py -- <složka>"""
import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import *
out = sys.argv[sys.argv.index('--') + 1]; os.makedirs(out, exist_ok=True)
for o in list(bpy.data.objects):
    if o.type != 'MESH' or o.get('role') == 'pomocné': bpy.data.objects.remove(o); continue
    for a in ('hustota', 'plan'):
        if a in o.data.attributes: o.data.attributes.remove(o.data.attributes[a])
for m in bpy.data.materials:
    n = m.node_tree and m.node_tree.nodes.get('PEČENÍ')
    if n: m.node_tree.nodes.remove(n)
bpy.ops.export_scene.gltf(filepath=os.path.join(out, 'byt.gltf'), export_format='GLTF_SEPARATE', export_texture_dir='textury', export_image_format='JPEG', export_jpeg_quality=88, export_yup=True, export_apply=False, export_animations=False, export_skins=False, export_morph=False, export_lights=False, export_cameras=False, export_tangents=True, export_vertex_color='MATERIAL', export_extras=True)
print('vyvezeno', sum(os.path.getsize(os.path.join(d, f)) for d, _, fs in os.walk(out) for f in fs) // 2**20, 'MB')
