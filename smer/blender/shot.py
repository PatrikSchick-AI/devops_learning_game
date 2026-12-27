"""Vyfotí uloženou scénu: blender -b scena.blend -P shot.py -- <obrázek> [vzorků] [šířka] [azimut,sklon,vzdálenost,x,y,z[,ohnisko]]"""
import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from scene import *
a = sys.argv[sys.argv.index('--') + 1:]
w = int(a[2]) if len(a) > 2 else 1280
setup(int(a[1]) if len(a) > 1 else 64, (w, w * 9 // 16))
if len(a) > 3:
    v = [float(x) for x in a[3].split(',')]
    camera('fotka', target=v[3:6], azimuth=v[0], pitch=v[1], dist=v[2], lens=v[6] if len(v) > 6 else 35)
bpy.context.scene.render.filepath = a[0]
bpy.ops.render.render(write_still=True)
