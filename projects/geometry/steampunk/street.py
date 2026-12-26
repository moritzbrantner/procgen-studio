"""Stage the finished GLBs along a quay, without changing their scale or origins."""
import sys
from pathlib import Path
import bpy
from mathutils import Vector

root = Path(sys.argv[-1]).resolve()
bpy.ops.wm.read_factory_settings(use_empty=True)
s = bpy.context.scene
s.render.engine = 'CYCLES'
s.cycles.samples = 24
s.cycles.use_denoising = True
s.render.resolution_x, s.render.resolution_y = 1600, 1100
s.render.resolution_percentage = 100
s.world = bpy.data.worlds.new("Blue hour")
s.world.color = (.134,.186,.266)
s.view_settings.look = 'AgX - Medium High Contrast'
s.render.filepath = str(root/'Brasswater.png')
library = {}


def place(name, x, y, z=0, angle=0):
    if name not in library:
        bpy.ops.object.select_all(action='DESELECT')
        bpy.ops.import_scene.gltf(filepath=str(root/'models'/name/'display.glb'))
        obj, = [o for o in bpy.context.selected_objects if o.type=='MESH']
        obj.parent = None
        obj.name = name
        library[name] = obj
    else:
        obj = library[name].copy()
        s.collection.objects.link(obj)
    obj.rotation_mode = 'XYZ'
    obj.rotation_euler[2] = angle
    obj.location = (x,y,z)


def slab(name, size, pos, color, rough=.53):
    bpy.ops.mesh.primitive_cube_add(size=1,location=pos)
    obj = bpy.context.object
    obj.name, obj.dimensions = name, size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    bevel = obj.modifiers.new("Edge", 'BEVEL')
    bevel.width, bevel.segments = .043, 2
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    mat.diffuse_color, mat.roughness = (*color,1), rough
    if not mat.node_tree.nodes.get('Weather'):
        nodes, links = mat.node_tree.nodes, mat.node_tree.links
        noise = nodes.new('ShaderNodeTexNoise')
        noise.name = 'Weather'
        noise.inputs['Scale'].default_value = 1.65 if name == 'Canal' else 6
        noise.inputs['Detail'].default_value = 5
        noise.inputs['Roughness'].default_value = .64
        coord = nodes.new('ShaderNodeTexCoord')
        stretch = nodes.new('ShaderNodeVectorMath')
        stretch.operation = 'MULTIPLY'
        stretch.inputs[1].default_value = (.61,3.8,1) if name=='Canal' else (1,1,1)
        links.new(coord.outputs['Object'],stretch.inputs[0])
        links.new(stretch.outputs[0],noise.inputs['Vector'])
        bump = nodes.new('ShaderNodeBump')
        bump.inputs['Strength'].default_value = .33
        bump.inputs['Distance'].default_value = .038
        links.new(noise.outputs['Fac'],bump.inputs['Height'])
        links.new(bump.outputs['Normal'],nodes['Principled BSDF'].inputs['Normal'])
        for node, x in [(coord,-1250),(stretch,-1020),(noise,-810),(bump,-524)]:
            node.location.x = x
    surface = mat.node_tree.nodes.get('Principled BSDF')
    surface.inputs['Base Color'].default_value = (*color,1)
    surface.inputs['Roughness'].default_value = rough
    obj.data.materials.append(mat)


def light(pos, energy, color, width, target=None):
    bpy.ops.object.light_add(type='AREA' if target else 'POINT', location=pos)
    obj = bpy.context.object
    obj.data.energy, obj.data.color = energy, color
    if target:
        obj.data.size = width
        obj.rotation_euler = (Vector(target)-obj.location).to_track_quat('-Z','Y').to_euler()
    else:
        obj.data.shadow_soft_size = width


slab("Canal",(300,300,.2),(0,0,-1.03),(.012,.024,.032),.127)
slab("Quay",(26,11,1.52),(0,.5,-.83),(.064,.061,.059))
for i in range(13):
    for j in range(6):
        slab("Pavers",(1.985,1.808,.156),(i*2-12, j*1.831-4.08,-.078),(.078,.087,.094),.285)
    slab("Coping",(1.973,.385,.43),(i*2-12,-5,-.192),(.122,.126,.125))
for name,x in [('beacon',-10.34),('townhouse',-5.67),('clocktower',-1),('emporium',3.65),('townhouse',8.34)]:
    place(name,x,.83)
for x in [-11.6,-7.6,-3.6,.4,4.4,8.4,11.6]:
    place('bollard',x,-4.71)
for x in [-8.7,-3.24,2.1,7.15,11.6]:
    place('streetlight',x,-3.56)
    for offset in [-.76,.76]:
        light((x+offset,-3.73,3.14),81,(1,.413,.122),.36)
for x in [-10.3,-5.7,-1.6,2.42,6.42,10]:
    place('railing',x,-4.8)
for x in [-6.1,5.25]:
    place('bench',x,-2.62)
place('boiler',10.94,-1.38)
place('crate',-11.42,-2.81,0,.32)
place('crate',-10.23,-3.32,0,-.17)
place('crate',-11.35,-2.83,.961,-.23)
place('stack',-7.53,4.86)
place('stack',6.55,4.73)
light((-10,-12,21),3150,(.72,.839,1),8,(0,0,4))
light((16,-8,12),1570,(.47,.65,1),9,(0,0,6))
light((1,9,19),3270,(.88,.796,.711),6,(0,0,6))
for x, z in [(-9.43,4.27),(-4.75,4.27),(4.55,7.27),(9.25,4.27)]:
    light((x,-1.89,z),29,(1,.408,.138),.58)
light((3.91,-2.324,1.396),42,(1,.516,.206),.8)
light((-1,-2.12,10.48),39,(1,.568,.251),1.04)
bpy.ops.object.camera_add(location=(17,-42,23))
cam = s.camera = bpy.context.object
cam.rotation_euler = (Vector((0,0,7.23))-cam.location).to_track_quat('-Z','Y').to_euler()
cam.data.type, cam.data.ortho_scale = 'ORTHO', 32.9
if '--perspective' in sys.argv:
    # Continue the buildings around the bend, behind the foreground block.
    for i, x in enumerate([-34,-25,-16,-7,2,11,20,29]):
        place('works',x,10+i%2*4,0)
        place('stack',x+2.65,18,3+i%3*2)
    for x in [-24.32,-19.62,-14.92,15.92,20.68]:
        place('townhouse',x,.95)
    slab('Wharf',(90,38,1.36),(0,14.39,-.756),(.057,.067,.077))
    cam.location = (13,-27,6.11)
    cam.rotation_euler = (Vector((-.5,0,7.32))-cam.location).to_track_quat('-Z','Y').to_euler()
    cam.data.type = 'PERSP'
    cam.data.lens = 35
    s.render.filepath = str(root/'Waterfront.png')
    s.render.resolution_y = 1060
    s.cycles.samples = 36
    s.world.color = (.185,.253,.367)
    # A thin layer of damp air separates the industrial skyline from the quay.
    bpy.ops.mesh.primitive_cube_add(size=1,location=(0,18,12))
    haze = bpy.context.object
    haze.dimensions = (98,43,52)
    fog = bpy.data.materials.new('River mist')
    volume = fog.node_tree.nodes.new('ShaderNodeVolumeScatter')
    volume.inputs['Density'].default_value = .017
    volume.inputs['Color'].default_value = (.659,.756,.903,1)
    volume.inputs['Anisotropy'].default_value = .21
    output = fog.node_tree.nodes['Material Output']
    fog.node_tree.links.remove(output.inputs['Surface'].links[0])
    fog.node_tree.links.new(volume.outputs[0],output.inputs['Volume'])
    haze.data.materials.append(fog)
bpy.ops.file.pack_all()
bpy.context.preferences.filepaths.save_version = 0
bpy.ops.wm.save_as_mainfile(filepath=str(root/('Waterfront.blend' if '--perspective' in sys.argv else 'Quay.blend')),compress=True)
bpy.ops.render.render(write_still=True)
