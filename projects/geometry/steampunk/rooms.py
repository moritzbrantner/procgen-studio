"""Review the actual enterable GLB at eye height. The lights belong to the review scene."""
from pathlib import Path
import sys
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
bpy.ops.import_scene.gltf(filepath=str(root/'models/townhouse-inside/display.glb'))


def point(pos, watts, color, size):
    bpy.ops.object.light_add(type='POINT',location=pos)
    lamp = bpy.context.object.data
    lamp.energy, lamp.color, lamp.shadow_soft_size = watts, color, size


for floor in (0, 3):
    point((-1.44,-.36,2.18+floor),48,(1,.48,.175),.19)
    point((1.57,-.891,1.66+floor),42,(.433,.653,1),.6)
    point((.21,1.247,2.53+floor),22,(1,.578,.283),.32)
point((1.21,-1.34,1.4),29,(1,.51,.17),.16)
point((-.53,-2.58,2.05),125,(.483,.683,1),.59)
bpy.ops.object.camera_add()
cam = scene.camera = bpy.context.object
for name, pos, target, lens in [
    ('Inside',(-.564,-1.819,1.57),(.047,.69,1.254),14),
    ('Landing',(1.494,1.621,4.562),(-.12,-.72,4.058),17),
]:
    cam.location = pos
    cam.rotation_euler = (Vector(target)-cam.location).to_track_quat('-Z','Y').to_euler()
    cam.data.lens = lens
    scene.render.filepath = str(root/(name+'.png'))
    bpy.ops.render.render(write_still=True)
