"""Build Blender Asset Browser collections from one verified, local release."""
from hashlib import sha256
import json
from pathlib import Path
import sys
import os
import shutil
import subprocess
from tempfile import TemporaryDirectory

import bpy

source, release, target = sys.argv[sys.argv.index("--") + 1:]
library = Path(source).resolve()
bundle = next(b for b in json.loads((library / "library.json").read_text())["bundles"]
              if b["release"] == release)
root = library / bundle["sha256"]
if root.parent != library or Path(target).exists():
    raise ValueError("Expected a verified bundle and fresh destination")
for path, digest in bundle["hashes"].items():
    file = (root / path).resolve()
    if not file.is_relative_to(root) or sha256(file.read_bytes()).hexdigest() != digest:
        raise ValueError("Changed resource " + path)


# Blender's KTX import creates a packed float image per material. Decode once per
# unique texture and let Blender share the PNG across the release's scenes.
workspace = TemporaryDirectory()
cache = Path(workspace.name)
decoded = {}


def editable_scene(path):
    if path.suffix != ".gltf" or not shutil.which("ktx"):
        return path
    doc = json.loads(path.read_bytes())
    extension = "KHR_texture_basisu"
    if extension not in doc.get("extensionsUsed", []):
        return path
    for resource in doc.get("images", []) + doc.get("buffers", []):
        if "uri" not in resource or resource["uri"].startswith("data:"):
            continue
        file = (path.parent / resource["uri"]).resolve()
        digest = bundle["hashes"][file.relative_to(root).as_posix()]
        if file.suffix == ".ktx2":
            output = cache / (digest + ".png")
            if output not in decoded:
                subprocess.run(["ktx", "extract", "--transcode", "rgba8", file, output], check=True)
                decoded[output] = digest
            file = output
            resource["mimeType"] = "image/png"
        resource["uri"] = os.path.relpath(file, cache)
    for texture in doc.get("textures", []):
        extensions = texture.get("extensions", {})
        if extension in extensions:
            texture["source"] = extensions.pop(extension)["source"]
            if not extensions:
                del texture["extensions"]
    for key in ("extensionsUsed", "extensionsRequired"):
        if extension in doc.get(key, []):
            doc[key].remove(extension)
            if not doc[key]:
                del doc[key]
    scene = cache / "asset.gltf"
    scene.write_text(json.dumps(doc))
    return scene


bpy.ops.wm.read_factory_settings(use_empty=True)
records = []
textures = {}
for asset in bundle["assets"]:
    path = root / asset["path"]
    if path.suffix not in (".gltf", ".glb"):
        continue
    if asset["path"] not in bundle["hashes"]:
        raise ValueError("Unknown scene")
    name = asset["key"] + " · " + asset["variant"]
    previous = set(bpy.data.objects)
    actions = set(bpy.data.actions)
    before = set(bpy.data.images)
    result = bpy.ops.import_scene.gltf(filepath=str(editable_scene(path)), import_pack_images=False, disable_bone_shape=True)
    # glTF uses relative paths inside each scene folder. Match identical bytes
    # only when Blender also interprets the channels in the same colour space.
    for image in set(bpy.data.images) - before:
        if image.packed_file:
            digest = sha256(image.packed_file.data).hexdigest()
        else:
            file = Path(bpy.path.abspath(image.filepath)).resolve()
            digest = decoded.get(file) or bundle["hashes"][file.relative_to(root).as_posix()]
        signature = (digest, image.colorspace_settings.name, image.alpha_mode)
        original = textures.setdefault(signature, image)
        if original != image:
            image.user_remap(original)
            bpy.data.images.remove(image)
    objects = set(bpy.data.objects) - previous
    clips = set(bpy.data.actions) - actions
    if "FINISHED" not in result or not objects:
        raise ValueError("Empty import " + name)
    if asset.get("skins") and not any(obj.type == "ARMATURE" for obj in objects):
        raise ValueError("Missing rig " + name)
    if asset.get("animations") and not clips:
        raise ValueError("Missing animation " + name)
    if any(bone.custom_shape in objects for obj in objects if obj.type == "ARMATURE"
           for bone in obj.pose.bones):
        raise ValueError("Rig display geometry entered " + name)
    collection = bpy.data.collections.new(name)
    for obj in sorted(objects, key=lambda o: o.name):
        for parent in list(obj.users_collection):
            parent.objects.unlink(obj)
        collection.objects.link(obj)
    for clip in clips:
        clip.use_fake_user = True
        clip["source_key"] = name
        clip.asset_mark()
        clip.asset_data.tags.new(release)
    collection.asset_mark()
    collection.asset_data.description = release + " / " + name
    for tag in [release, asset["variant"], *(['rigged'] if asset.get('skins') else [])]:
        collection.asset_data.tags.new(tag)
    collection["manifest_sha256"] = bundle["sha256"]
    collection["source_asset"] = json.dumps(asset)
    records.append((collection.name, len(objects), len(clips)))
if not records:
    raise ValueError("No Blender scenes in " + release)
bpy.ops.file.pack_all()
bpy.ops.wm.save_as_mainfile(filepath=str(Path(target).resolve()), compress=True)
workspace.cleanup()
bpy.ops.wm.open_mainfile(filepath=str(Path(target).resolve()), load_ui=False, use_scripts=False)
for name, count, _ in records:
    item = bpy.data.collections[name]
    if not item.asset_data or len(item.objects) != count:
        raise ValueError("Missing collection " + name)
if any(i.source == "FILE" and not i.packed_file for i in bpy.data.images):
    raise ValueError("Unpacked texture")
if len(bpy.data.actions) < sum(row[2] for row in records):
    raise ValueError("Missing actions")
print("Verified", release, len(records), "collections", len(bpy.data.actions), "actions")
