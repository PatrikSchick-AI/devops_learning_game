"""Vymění světla v uložené scéně, aby se kvůli nim nemusel stavět celý byt."""
import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from scene import *
for o in [o for o in bpy.data.objects if o.type == 'LIGHT']: bpy.data.objects.remove(o)
lights()
bpy.ops.wm.save_mainfile()
