import bpy, math, sys
from pathlib import Path
from mathutils import Vector
bpy.ops.wm.read_factory_settings(use_empty=True)
s=bpy.context.scene
s.render.engine='CYCLES'
s.cycles.samples=14
s.cycles.use_denoising=True
s.world=bpy.data.worlds.new("Sky")
s.world.color=(.055,.068,.091)
s.render.resolution_x=1440
s.render.resolution_y=820
s.render.resolution_percentage=100
s.render.filepath=str(Path(sys.argv[-1],'Hardware.png').resolve())
def aim(o,to):
 o.rotation_euler=(Vector(to)-o.location).to_track_quat('-Z','Y').to_euler()
bpy.ops.object.camera_add(location=(0,-16,9))
cam=s.camera=bpy.context.object
aim(cam,(0,0,0))
cam.data.type='ORTHO'
cam.data.ortho_scale=12
right=Vector((1,0,0));up=Vector((0,9,16)).normalized()
for i,name in enumerate(['cog-24','bolt','nut','valve','boiler','gears','dynamo']):
 p=Path(sys.argv[-1],'models',name,'display.glb')
 if not p.exists():continue
 bpy.ops.object.select_all(action='DESELECT')
 bpy.ops.import_scene.gltf(filepath=str(p.resolve()))
 meshes=[o for o in bpy.context.selected_objects if o.type=='MESH']
 o=meshes[0]
 o.parent=None
 o.rotation_mode="XYZ"
 o.rotation_euler[2]=.48
 bpy.context.view_layer.update()
 pts=[o.matrix_world@v.co for v in o.data.vertices]
 xs=[v.x for v in pts]; ys=[up.dot(v) for v in pts]
 width,height=max(xs)-min(xs),max(ys)-min(ys)
 scale=min((2.55 if i<4 else 3.5)/width,2.7/height)
 dest=right*((i-1.5)*2.9 if i<4 else (i-5)*3.95)+up*(1.64 if i<4 else -1.64)
 o.scale*=scale
 o.location=dest-scale*(right*((max(xs)+min(xs))/2)+up*((max(ys)+min(ys))/2))
for pos,power,size in [((-4,-5,8),880,4),((6,-4,4),430,4),((1,4,7),1130,3)]:
 bpy.ops.object.light_add(type='AREA', location=pos)
 l=bpy.context.object;l.data.energy=power;l.data.shape='DISK';l.data.size=size;aim(l,(0,0,0))
 l.data.color=(.64,.79,1) if pos[0]>3 else (1,.81,.618)
bpy.ops.render.render(write_still=True)
