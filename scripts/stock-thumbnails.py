"""Render one square Asset Browser thumbnail per finished stock display, in isolation."""
import json
from pathlib import Path
import sys

import bpy
from mathutils import Vector

models = Path(sys.argv[sys.argv.index("--") + 1]).resolve()
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "CYCLES"
scene.cycles.samples = 5
scene.cycles.use_denoising = True
scene.world = bpy.data.worlds.new("Sky")
scene.world.color = (.4, .44, .5)
scene.render.resolution_x = scene.render.resolution_y = 192
scene.render.resolution_percentage = 100
scene.render.film_transparent = True
scene.render.image_settings.color_mode = "RGBA"
bpy.ops.object.camera_add(location=(0, -8, 3.8))
cam = scene.camera = bpy.context.object
cam.data.type = "ORTHO"
cam.data.ortho_scale = 3
cam.rotation_euler = (-cam.location).to_track_quat("-Z", "Y").to_euler()
up = Vector((0, 3.8, 8)).normalized()
for pos, power in [((-3, -4, 6), 690), ((4, -2, 3), 360), ((1, 4, 6), 850)]:
    bpy.ops.object.light_add(type="AREA", location=pos)
    lamp = bpy.context.object
    lamp.data.energy = power
    lamp.data.size = 4
    lamp.rotation_euler = (-lamp.location).to_track_quat("-Z", "Y").to_euler()

for manifest in sorted(models.glob("*/parts.json")):
    folder = manifest.parent
    display = next(f for f in json.loads(manifest.read_text())["files"] if f["role"] == "display")
    bpy.ops.object.select_all(action="DESELECT")
    bpy.ops.import_scene.gltf(filepath=str(folder / display["path"]))
    imported = list(bpy.context.selected_objects)
    obj, = [o for o in imported if o.type == "MESH"]
    obj.parent = None
    obj.rotation_mode = "XYZ"
    # Face the broad side towards the camera, with enough turn to read its depth.
    width, _, depth = (b - a for a, b in zip(display["min"], display["max"]))
    obj.rotation_euler[2] = 1.15 if depth > width * 1.12 else .42
    bpy.context.view_layer.update()
    points = [obj.matrix_world @ v.co for v in obj.data.vertices]
    xs, ys = [v.x for v in points], [up.dot(v) for v in points]
    scale = 2.69 / max(max(xs) - min(xs), max(ys) - min(ys))
    obj.scale *= scale
    obj.location = -scale * (Vector(((max(xs) + min(xs)) / 2, 0, 0)) + up * ((max(ys) + min(ys)) / 2))
    scene.render.filepath = str(folder / "preview.png")
    bpy.ops.render.render(write_still=True)
    for o in imported:
        bpy.data.objects.remove(o, do_unlink=True)
    bpy.data.orphans_purge(do_recursive=True)
