"""Non-destructive Geometry Nodes placement for collection assets in Blender."""
from pathlib import Path
import sys
import bpy

producer, catalog, target = map(Path, sys.argv[sys.argv.index("--") + 1:])
sys.path.insert(0, str(producer / "adapters/blender/geometry_nodes"))
import core

bpy.ops.wm.read_factory_settings(use_empty=True)
core.build_blocks()
tree = core.tree("Place a collection", "Repeat a whole asset along a row or scatter it on a surface.")
core.socket(tree, "Instances", "OUTPUT", "NodeSocketGeometry", "Linked copies, retaining the source hierarchy.")


def control(name, kind, description, *values):
    return core.socket(tree, name, "INPUT", "NodeSocket" + kind, description, *values)


control("Surface", "Geometry", "Scatter on this object's faces.")
asset = control("Asset", "Collection", "Collection from a Blender asset library.")
distant = control("Distant", "Collection", "Optional reduced version at the same origin.")
preview = control("Use Distant", "Bool", "Preview the reduced collection.", False)
count = control("Count", "Int", "Number of copies along the row.", 1, 1, 512)
control("Pitch", "Vector", "Distance between row entries in metres.", (2, 0, 0))
scatter = control("Scatter", "Bool", "Use the surface instead of the row.", False)
control("Density", "Float", "Copies per square metre.", 1, 0, 100)
seed = control("Seed", "Int", "Repeatable surface distribution.", 71, 0, 2147483647)
control("Scale", "Float", "Uniform instance scale.", 1, .001, 100)
control("Rotation", "Vector", "Local rotation in radians.", (0, 0, 0))

control("Mix Children", "Bool", "Pick one whole child collection per point. Keep disabled for individual rigs.", False)
control("Variation Seed", "Int", "Choose models and transforms independently of the scatter layout.", 17, 0, 2147483647)
control("Size Spread", "Float", "Fractional variation around Scale.", 0, 0, .9)
control("Yaw Spread", "Float", "Maximum turn in either direction, in radians.", 0, 0, 3.141593)

src = core.node(tree, "NodeGroupInput", (-900, 50)).outputs
view = core.node(tree, "GeometryNodeSwitch", (-300, -400), "Choose detail", input_type="GEOMETRY")
row = core.node(tree, "GeometryNodeMeshLine", (-560, 420), "Regular placement", mode="OFFSET")
surface = core.node(tree, "GeometryNodeDistributePointsOnFaces", (-560, 100), "Surface scatter")
points = core.node(tree, "GeometryNodeSwitch", (-270, 250), "Choose layout", input_type="GEOMETRY")
copies = core.node(tree, "GeometryNodeInstanceOnPoints", (750, 100), "Keep shared instances")
out = core.node(tree, "NodeGroupOutput", (1040, 100))
for i, key in enumerate(("Asset", "Distant")):
    read = core.node(tree, "GeometryNodeCollectionInfo", (-560, -280 - i * 240), key)
    core.link(tree, src[key], read.inputs["Collection"])
    core.link(tree, src["Mix Children"], read.inputs["Separate Children"])
    core.link(tree, read.outputs[0], view.inputs["True" if i else "False"])
for name, node, key in [
    ("Count", row, "Count"), ("Pitch", row, "Offset"), ("Surface", surface, "Mesh"),
    ("Seed", surface, "Seed"), ("Density", surface, "Density"), ("Use Distant", view, "Switch"),
    ("Scatter", points, "Switch"), ("Mix Children", copies, "Pick Instance"),
]:
    core.link(tree, src[name], node.inputs[key])
core.link(tree, row.outputs["Mesh"], points.inputs["False"])
core.link(tree, surface.outputs["Points"], points.inputs["True"])
core.link(tree, points.outputs[0], copies.inputs["Points"])
core.link(tree, view.outputs[0], copies.inputs["Instance"])
# Index, scale and heading are independent fields. Collection children stay intact.
length = core.node(tree, "GeometryNodeAttributeDomainSize", (0, -180), "Available variants", component="INSTANCES")
core.link(tree, view.outputs[0], length.inputs["Geometry"])
for slot, label in enumerate(["Choose model", "Vary scale", "Turn about Z"]):
    y = -420 - 330 * slot
    random = core.node(tree, "GeometryNodeGroup", (0, y), label)
    random.node_tree = bpy.data.node_groups[core.SEEDED_VALUE]
    random.inputs["Slot"].default_value = slot
    core.link(tree, src["Variation Seed"], random.inputs["Seed"])
    value = random.outputs["Value"]
    if slot == 0:
        core.link(tree, length.outputs["Instance Count"], random.inputs["Max"])
        index = core.node(tree, "FunctionNodeFloatToInt", (320, y), rounding_mode="FLOOR")
        core.link(tree, value, index.inputs[0])
        core.link(tree, index.outputs[0], copies.inputs["Instance Index"])
        continue
    random.inputs["Min"].default_value = -1
    spread = core.node(tree, "ShaderNodeMath", (210, y), operation="MULTIPLY_ADD" if slot == 1 else "MULTIPLY")
    core.link(tree, value, spread.inputs[0])
    core.link(tree, src["Size Spread" if slot == 1 else "Yaw Spread"], spread.inputs[1])
    if slot == 1:
        spread.inputs[2].default_value = 1
        size = core.node(tree, "ShaderNodeMath", (430, y), operation="MULTIPLY")
        core.link(tree, src["Scale"], size.inputs[0])
        core.link(tree, spread.outputs[0], size.inputs[1])
        core.link(tree, size.outputs[0], copies.inputs["Scale"])
    else:
        axis = core.node(tree, "ShaderNodeCombineXYZ", (410, y))
        core.link(tree, spread.outputs[0], axis.inputs["Z"])
        heading = core.node(tree, "ShaderNodeVectorMath", (600, y), operation="ADD")
        core.link(tree, src["Rotation"], heading.inputs[0])
        core.link(tree, axis.outputs[0], heading.inputs[1])
        core.link(tree, heading.outputs[0], copies.inputs["Rotation"])
core.link(tree, copies.outputs["Instances"], out.inputs["Instances"])
tree.asset_mark()

# Evaluate real linked assets before writing the portable modifier without test fixtures.
bpy.ops.mesh.primitive_plane_add(size=5)
host = bpy.context.object
modifier = host.modifiers.new(tree.name, "NODES")
modifier.node_group = tree


def positions():
    host.update_tag()
    bpy.context.view_layer.update()
    return sorted(tuple(item.matrix_world.translation) for item in bpy.context.evaluated_depsgraph_get().object_instances
                  if item.is_instance and item.object.type == 'MESH')


for release, key, low in [
    ("greyhaven-marsh-plants", "greyhaven-marsh-plants.kit.cattails", "lod1"),
    ("climbing-kit", "climbing.kit.ladder-3m", "lod1"),
    ("villagers", "villager.elder", "default"),
]:
    with bpy.data.libraries.load(str(catalog / (release + ".blend")), link=True) as (_, data):
        data.collections = [key + " · default", key + " · " + low]
    getattr(modifier.properties.inputs, asset.identifier).value = data.collections[0]
    getattr(modifier.properties.inputs, distant.identifier).value = data.collections[1]
    getattr(modifier.properties.inputs, preview.identifier).value = False
    getattr(modifier.properties.inputs, scatter.identifier).value = False
    getattr(modifier.properties.inputs, count.identifier).value = 1
    first = positions()
    getattr(modifier.properties.inputs, count.identifier).value = 3
    if not first or len(positions()) != 3 * len(first):
        raise ValueError("Row count mismatch")
    getattr(modifier.properties.inputs, preview.identifier).value = True
    if not positions():
        raise ValueError("Missing distant asset")
    getattr(modifier.properties.inputs, scatter.identifier).value = True
    getattr(modifier.properties.inputs, seed.identifier).value = 71
    samples = positions()
    getattr(modifier.properties.inputs, seed.identifier).value = 72
    if not samples or positions() == samples:
        raise ValueError("Seed ignored")
    getattr(modifier.properties.inputs, seed.identifier).value = 71
    if positions() != samples:
        raise ValueError("Unstable scatter")
    print("Verified", key, len(samples), "scattered meshes")
bpy.data.libraries.write(str(target), {tree}, fake_user=True, compress=True)
bpy.ops.wm.open_mainfile(filepath=str(target), load_ui=False, use_scripts=False)
if bpy.data.libraries or not bpy.data.node_groups["Place a collection"].asset_data:
    raise ValueError("Placement library missing or depends on a fixture")
