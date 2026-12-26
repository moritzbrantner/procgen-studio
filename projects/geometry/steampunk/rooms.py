"""Review the actual enterable GLB at eye height. The lights belong to the review scene."""
from pathlib import Path
import sys
import json
import bpy
from mathutils import Vector

root = Path(sys.argv[-1]).resolve()
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.samples = 18
scene.cycles.use_denoising = True
scene.render.resolution_x = 1280
scene.render.resolution_y = 840
scene.render.resolution_percentage = 100
scene.world = bpy.data.worlds.new('Dusk')
scene.world.color = (.13,.21,.33)
scene.view_settings.look = 'AgX - Medium High Contrast'
folder = root/'models/townhouse-inside'
metadata = folder/'family.json'
options = json.loads(metadata.read_text())['options'] if metadata.is_file() else {}
sx, sy = options.get('width',4)/4, options.get('depth',4)/4
bpy.ops.import_scene.gltf(filepath=str(folder/'display.glb'))


def scaled(pos):
    return pos[0]*sx, pos[1]*sy, pos[2]


def point(pos, watts, color, size):
    bpy.ops.object.light_add(type='POINT',location=scaled(pos))
    lamp = bpy.context.object.data
    lamp.energy, lamp.color, lamp.shadow_soft_size = watts, color, size


for floor in range(0, 3*options.get("floors",2), 3):
    point((-1.44,-.36,2.18+floor),48,(1,.48,.175),.19)
    point((1.57,-.891,1.66+floor),42,(.433,.653,1),.6)
    point((.21,1.247,2.53+floor),22,(1,.578,.283),.32)
point((1.21,-1.34,1.4),29,(1,.51,.17),.16)
point((-.53,-2.58,2.05),125,(.483,.683,1),.59)
views = []
if options.get('wing'):
    for z in range(0, 3*options.get("floors",2), 3):
        point((3.21,-.57,z+2.42),84,(1,.57,.29),.39)
        point((5.37,-.92,z+1.91),65,(.5,.75,1),.6)
    views.extend([('Passage',(.12,-.86,1.58),(4.33,.16,1.42),20),
                  ('Loft',(2.48,1.29,4.59),(5.15,-1.47,4.28),16)])
if options.get('cellar'):
    point((3.24,.22,-.66),61,(.42,.68,1),.42)
    point((5.21,-1.61,-1.35),58,(1,.49,.21),.25)
    views.append(('Cellar',(2.38,-1.46,-1.55),(5.02,-.26,-1.94),16))
bpy.ops.object.camera_add()
cam = scene.camera = bpy.context.object
for name, pos, target, lens in views + [
    ('Inside',(-.564,-1.819,1.57),(.047,.69,1.254),14),
    ('Landing',(1.494,1.621,4.562),(-.12,-.72,4.058),17),
]:
    cam.location = scaled(pos)
    cam.rotation_euler = (Vector(scaled(target))-cam.location).to_track_quat('-Z','Y').to_euler()
    cam.data.lens = lens
    scene.render.filepath = str(root/(name+'.png'))
    bpy.ops.render.render(write_still=True)
