"""Stage a stock district from its checked placement file, with editable local libraries."""
from pathlib import Path
import json
import math
import sys
import bpy
from mathutils import Vector

layout, sources, target, *options = sys.argv[sys.argv.index("--")+1:]
target = Path(target).resolve()
source = Path(sources).resolve()
spec = json.loads(source.read_text())
record = json.loads(Path(layout).read_text())
plan = record["plan"]
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.name = "Waterfront " + str(record["seed"])
scene["layout"] = json.dumps(record)
scene.world = bpy.data.worlds.new("Cloud cover")
if not scene.world.node_tree:
    scene.world.use_nodes = True
sky = scene.world.node_tree
background = next(node for node in sky.nodes if node.type == "BACKGROUND")
cloud = sky.nodes.new("ShaderNodeTexNoise")
cloud.location = (-610,0)
cloud.inputs["Scale"].default_value = 3.8
cloud.inputs["Detail"].default_value = 6
cloud.inputs["Roughness"].default_value = .62
ramp = sky.nodes.new("ShaderNodeValToRGB")
ramp.location = (-350,0)
ramp.color_ramp.elements[0].position = .26
ramp.color_ramp.elements[0].color = (.09,.136,.21,1)
ramp.color_ramp.elements[1].position = .78
ramp.color_ramp.elements[1].color = (.71,.74,.77,1)
coord = sky.nodes.new("ShaderNodeTexCoord")
coord.location = (-910,0)
sky.links.new(coord.outputs["Normal"],cloud.inputs["Vector"])
sky.links.new(cloud.outputs["Fac"],ramp.inputs["Fac"])
sky.links.new(ramp.outputs["Color"],background.inputs["Color"])
background.inputs["Strength"].default_value = .47
scene.render.engine = "CYCLES"
scene.cycles.samples = 12
scene.cycles.max_bounces = 4
scene.cycles.transparent_max_bounces = 64
scene.cycles.use_denoising = True
scene.render.resolution_x = 1440
scene.render.resolution_y = 840
scene.render.resolution_percentage = 100
scene.view_settings.look = "AgX - Medium High Contrast"
scene.view_settings.exposure = .55
length, width, walk = (plan[k] for k in ("length","width","walk"))
depth = plan["depth"] + walk + 1.8
if not all(math.isfinite(x) and x > 0 for x in (length,width,walk,depth)):
    raise ValueError("Invalid canal dimensions")


def group(title):
    result = bpy.data.collections.new(title)
    scene.collection.children.link(result)
    return result


banks = [group("North quay"),group("South quay")]
dressing = group("Shore and residents")
stage = group("Canal and paving")
stock = {}
requested = {p["key"] for p in plan["placements"]}
for file in spec["libraries"]:
    with bpy.data.libraries.load(str(source.parent/file),link=False) as (src, dest):
        dest.collections = src.collections
    for collection in dest.collections:
        if collection and collection.asset_data:
            for tag in collection.asset_data.tags:
                if tag.name in requested:
                    stock.setdefault(tag.name,collection)
if requested - stock.keys():
    raise ValueError("Missing linked assets " + str(requested-stock.keys()))


def instance(collection, parent, pos, yaw):
    obj = bpy.data.objects.new(collection.name, None)
    parent.objects.link(obj)
    obj.instance_type = "COLLECTION"
    obj.instance_collection = collection
    obj.empty_display_size = .25
    obj.location = pos
    obj.rotation_euler.z = yaw
    return obj


def point(pos, watts, radius):
    data = bpy.data.lights.new("Gaslight", "POINT")
    data.color = (1,.45,.155)
    data.energy = watts
    data.shadow_soft_size = radius
    obj = bpy.data.objects.new(data.name,data)
    stage.objects.link(obj)
    obj.location = pos


for item in plan["placements"]:
    row, col, key = (item[k] for k in ("row","col","key"))
    x, y, z = item["position"]
    obj = instance(stock[key], banks[row], (x,-z,y), item["yaw"])
    obj["stock_id"] = key
    obj["lot"] = col
    if key in spec.get("lights",{}):
        for dx, dy, height, watts in spec["lights"][key]:
            pos = obj.location + obj.rotation_euler.to_matrix() @ Vector((dx,dy,height))
            point(pos,watts,.23)


def finish(name, colour, rough, paving=False):
    mat = bpy.data.materials.new(name)
    if not mat.node_tree:
        mat.use_nodes = True
    mat.diffuse_color = (*colour,1)
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    bsdf = nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*colour,1)
    bsdf.inputs["Roughness"].default_value = rough
    coord = nodes.new("ShaderNodeTexCoord")
    coord.location = (-1020,0)
    tex = nodes.new("ShaderNodeTexBrick" if paving else "ShaderNodeTexNoise")
    tex.location = (-700,0)
    links.new(coord.outputs["Object"],tex.inputs["Vector"])
    if paving:
        tex.inputs["Scale"].default_value = 1.05
        tex.inputs["Mortar Size"].default_value = .009
        tex.inputs["Mortar Smooth"].default_value = .04
        tex.inputs["Brick Width"].default_value = .57
        tex.inputs["Row Height"].default_value = .34
        for key, factor in [("Color1",.5),("Color2",1.3),("Mortar",.19)]:
            tex.inputs[key].default_value = (*(c*factor for c in colour),1)
        links.new(tex.outputs["Color"],bsdf.inputs["Base Color"])
    else:
        tex.inputs["Scale"].default_value = 3.8
        tex.inputs["Detail"].default_value = 5
        tex.inputs["Distortion"].default_value = .37
        bsdf.inputs["IOR"].default_value = 1.333
    bump = nodes.new("ShaderNodeBump")
    bump.location = (-340,-200)
    bump.inputs["Strength"].default_value = .47 if paving else .33
    bump.inputs["Distance"].default_value = .027 if paving else .038
    bump.invert = paving
    links.new(tex.outputs["Fac"],bump.inputs["Height"])
    links.new(bump.outputs["Normal"],bsdf.inputs["Normal"])
    return mat


def block(name, size, pos, mat):
    x,y,z = [v/2 for v in size]
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata([(a,b,c) for c in (-z,z) for a,b in [(-x,-y),(x,-y),(x,y),(-x,y)]],[],
                     [(3,2,1,0),(4,5,6,7),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7)])
    mesh.materials.append(mat)
    obj = bpy.data.objects.new(name,mesh)
    obj.location = pos
    stage.objects.link(obj)
    return obj


paving = finish("Wet flagstones",(.113,.108,.103),.365,True)
water = finish("Lock water",(.009,.039,.043),.145)
stone = finish("Hewn granite",(.134,.13,.12),.51,True)
for slab in plan["slabs"]:
    x,y,z = slab["position"]
    w,h,d = slab["size"]
    finish_material = {"water":water, "quay":paving, "coping":stone}[slab["surface"]]
    block(slab["surface"].title(),(w,d,h),(x,-z,y),finish_material)
for person in spec.get("residents",[]):
    name = person["name"]
    with bpy.data.libraries.load(str(source.parent/person["file"]),link=False) as (src,dest):
        if name not in src.collections:
            raise ValueError("No character " + name)
        dest.collections = [name]
    rig = next(obj for obj in dest.collections[0].all_objects if obj.type == "ARMATURE")
    if len(rig.data.bones) != 65 or not rig.animation_data.action_slot:
        raise ValueError("Missing animated rig " + name)
    side = person["side"]
    instance(dest.collections[0],dressing,(person["x"],side*(width/2+walk*.64),.008),person["yaw"])
for patch in spec.get("habitats",[]):
    name = patch["name"]
    collection = bpy.data.collections.new(name)
    with bpy.data.libraries.load(str(source.parent/patch["file"]),link=False) as (src,dest):
        dest.objects = [name+" habitat",name+" growth","Bank surface"]
    for obj in dest.objects:
        collection.objects.link(obj)
    if patch["zone"] not in ("end","shore"):
        raise ValueError("Unknown planting zone")
    scale = patch["scale"]
    extent = dest.objects[-1].dimensions.x * scale
    if patch["zone"] == "end":
        pos = (length/2+1.5+extent/2,0,-.78)
        yaw = -math.pi/2
    else:
        pos = (patch["x"],width/2+extent*.23,-.76)
        yaw = 0
    instance(collection,dressing,pos,yaw).scale = (scale,)*3

bpy.ops.object.light_add(type="SUN",location=(0,0,18))
sun = bpy.context.object
sun.name = "Evening haze"
sun.data.energy = 1.58
sun.data.angle = .22
sun.data.color = (1,.798,.59)
sun.rotation_euler = (.46,-.89,-.42)
bpy.ops.object.camera_add()
cam = scene.camera = bpy.context.object
cam.data.clip_start = .05
scene.frame_set(9)
scene.render.image_settings.file_format = "PNG"
views = {
    "Quay": ((-length*.44,-1.7,2.52),(length*.06,1.63,3.54),24),
    "Overview": ((-length*.78,-35,32),(0,0,3.6),33),
    "Crossing": ((3.1,-1.62,1.68),(-4.2,4.7,2.98),22),
}


def look(name):
    pos,focus,lens = views[name]
    cam.location = pos
    cam.rotation_euler = (Vector(focus)-cam.location).to_track_quat("-Z","Y").to_euler()
    cam.data.lens = lens
    scene.render.filepath = "//"+target.stem+" "+name+".png"


look("Quay")
for screen in bpy.data.screens:
    for area in screen.areas:
        if area.type == "VIEW_3D":
            view = area.spaces.active
            view.region_3d.view_perspective = "CAMERA"
            view.shading.color_type = "MATERIAL"
            view.overlay.show_overlays = False
bpy.data.orphans_purge(do_recursive=True)
bpy.ops.file.pack_all()
bpy.context.preferences.filepaths.save_version = 0
bpy.ops.wm.save_as_mainfile(filepath=str(target),compress=True)
bpy.ops.wm.open_mainfile(filepath=str(target),load_ui=False,use_scripts=False)
scene = bpy.context.scene
cam = scene.camera
if bpy.data.libraries or len([o for o in scene.objects if "stock_id" in o]) != len(plan["placements"]):
    raise ValueError("Incomplete district")
for picture in bpy.data.images:
    if picture.source == "FILE" and not picture.packed_file:
        raise ValueError("Unpacked image " + picture.name)
# Check the actual reopened instances. A missing modifier or a disconnected rig
# can still give a convincing single frame.
for obj in scene.objects:
    if "stock_id" not in obj:
        continue
    displays = [m for m in obj.instance_collection.all_objects if m.type=="MESH" and not m.hide_render]
    if not displays or not all(any(mod.type == "NODES" and mod.node_group for mod in m.modifiers) for m in displays):
        raise ValueError("Missing linked assembly " + obj.name)
for patch in spec.get("habitats",[]):
    host = bpy.data.objects[patch["name"]+" habitat"]
    if not any(mod.type=="NODES" and mod.node_group for mod in host.modifiers):
        raise ValueError("Missing habitat " + host.name)
for person in spec.get("residents",[]):
    group = bpy.data.collections[person["name"]]
    rig = next(obj for obj in group.all_objects if obj.type=="ARMATURE")
    def pose_at(frame):
        scene.frame_set(frame)
        evaluated = rig.evaluated_get(bpy.context.evaluated_depsgraph_get())
        return [tuple(bone.tail) for bone in evaluated.pose.bones]
    if pose_at(0) == pose_at(9):
        raise ValueError("Unanimated resident " + person["name"])
print("Verified",len(plan["placements"]),"stock placements and",len(spec.get("residents",[])),"animated residents")
for name in options:
    look(name)
    bpy.ops.render.render(write_still=True)
