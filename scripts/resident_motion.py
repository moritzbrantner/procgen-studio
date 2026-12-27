"""Checked role selection and fitted foot annotations for the resident Blender workflow."""
import json
from math import isfinite
from pathlib import Path
from statistics import median

DEFAULT = ("Idle_Loop", "Walk_Loop", "Sword_Idle")


def select_motion(resource, release, key, paths, catalog, names, grip):
    """Merge selected streams by joint identity. The fitted grip owns only its finger channels."""
    base = json.loads(resource(release, "scenes/" + key + "/default.gltf").read_text())
    joints = base["skins"][0]["joints"]
    if (catalog["units"], catalog["up"], catalog["facing"]) != ("m", "+Y", "+Z"):
        raise ValueError("Unsupported motion space")
    wanted = set(names)
    if grip:
        wanted.add(grip)
    if not names or len(set(names)) != len(names) or grip in names:
        raise ValueError("Duplicate or empty action selection")
    motion = {"asset":base["asset"]}
    motion.update(skins=[{"joints": joints}], buffers=[], bufferViews=[], accessors=[], animations=[])
    records = {c["name"]: c for c in catalog["clips"]}
    actions, inventory = {}, {}
    streams = []
    for path in sorted(paths):
        if not path.startswith("scenes/" + key + ".clips/") or not path.endswith(".gltf"):
            continue
        file = resource(release, path)
        data = json.loads(file.read_text())
        if any(base["nodes"][i] != data["nodes"][i] for i in joints):
            raise ValueError("Clip and skin have different rest poses in " + path)
        selected = []
        for action in data["animations"]:
            name = action["name"]
            if name in inventory or not action["channels"]:
                raise ValueError("Duplicate or empty clip " + name)
            inventory[name] = {"family": Path(path).stem, "channels": len(action["channels"])}
            if name in wanted:
                selected.append(action)
        if not selected:
            continue
        if "nodes" not in motion:
            for field in ("scene","nodes","scenes"):
                motion[field] = data[field]
        buffer, view, offset = (len(motion[k]) for k in ("buffers", "bufferViews", "accessors"))
        for item in data["buffers"]:
            streams.append(resource(release, file.parent / item["uri"]))
            motion["buffers"].append(item)
        for item in data["bufferViews"]:
            item["buffer"] += buffer
            motion["bufferViews"].append(item)
        for item in data["accessors"]:
            item["bufferView"] += view
            motion["accessors"].append(item)
        for action in selected:
            name = action["name"]
            record = records[name]
            if record["rootMotion"] != "in-place" or not record["source"]["animationSha256"]:
                raise ValueError("Unsupported source for " + name)
            for sampler in action["samplers"]:
                sampler["input"] += offset
                sampler["output"] += offset
            duration = max(motion["accessors"][s["input"]]["max"][0] for s in action["samplers"])
            if abs(duration - record["durationSeconds"]) > .0001:
                raise ValueError("Source duration mismatch for " + name)
            if any(c["target"]["node"] not in joints for c in action["channels"]):
                raise ValueError("Channel outside rig " + name)
            actions[name] = action
    if missing := wanted - actions.keys():
        raise ValueError("No compatible channels for " + str(sorted(missing)))
    for name in names:
        action = actions[name]
        if grip:
            fingers = actions[grip]
            targets = [c["target"] for c in fingers["channels"]]
            channels = [c for c in action["channels"] if c["target"] not in targets]
            samplers = [action["samplers"][c["sampler"]] for c in channels]
            for i, channel in enumerate(channels):
                channel["sampler"] = i
            for channel in fingers["channels"]:
                channels.append({**channel, "sampler": len(samplers)})
                samplers.append(fingers["samplers"][channel["sampler"]])
            action.update(channels=channels, samplers=samplers)
        motion["animations"].append(action)
    return base["nodes"], motion, streams, inventory


def runs(samples):
    """Half-open cyclic intervals. A smaller end crosses the seam."""
    if all(samples):
        return [(0, len(samples))]
    pairs = []
    for i, down in enumerate(samples):
        if down and not samples[i-1]:
            end = (i+1) % len(samples)
            while samples[end]:
                end = (end+1) % len(samples)
            pairs.append((i, end))
    return pairs


def contacts(points, fps, speed, direction):
    # Blender forward is -Y. Subtract the matching support-relative displacement.
    heights = [p[2] for p in points]
    floor_z = min(heights)
    down = []
    for i, z in enumerate(heights):
        a, b = points[i-1], points[(i+1) % len(points)]
        vx = (b[0]-a[0])*fps/2 + speed*direction[0]
        vy = (b[1]-a[1])*fps/2 - speed*direction[1]
        down.append(z-floor_z <= .04 and vx*vx+vy*vy <= (.6*speed)**2)
    return runs(down)


def annotate(scene, rig, action, descriptor):
    import bpy
    from mathutils import Vector
    rig.animation_data_create().action = action
    rig.animation_data.action_slot = action.slots[0]
    fps = scene.render.fps / scene.render.fps_base
    count = round(action.frame_range[1])
    root = descriptor.get("sourceRootDisplacement", {})
    direction = Vector((root.get("x", 0), root.get("z", 0)))
    if not direction.length:
        direction = Vector((0, -1 if "_Bwd_" in descriptor["name"] else 1))
    direction.normalize()
    action["travelAxis"] = list(direction)
    speed = (descriptor.get("groundSpeedMetersPerSecond") or descriptor["sourceRootSpeedMetersPerSecond"]) * rig.parent["Height"]
    action["strideMeters"] = speed * count / fps
    landmarks = {}
    for side in ("l", "r"):
        ankle = rig.data.bones["foot_"+side]
        ball = rig.data.bones["ball_"+side]
        for tag, bone, joint in (("heel", ankle, ankle.head_local), ("ball", ball, ball.head_local),
                                 ("toe", ball, ball.tail_local)):
            sole = Vector((joint.x, joint.y, 0))
            local = bone.matrix_local.inverted() @ sole
            landmarks[side+"."+tag] = (bone.name, local)
    paths = {key: [] for key in landmarks}
    for i in range(count):
        scene.frame_set(i)
        bpy.context.view_layer.update()
        for key, (bone, local) in landmarks.items():
            paths[key].append(rig.matrix_world @ rig.pose.bones[bone].matrix @ local)
    # Some in-place clips retain a nominal root speed far below the speed
    # of the fitted sole. Only infer cadence when neither ball can plant.
    balls = [path for key, path in paths.items() if key.endswith(".ball")]
    if not any(contacts(path, fps, speed, direction) for path in balls):
        estimates = []
        for path in balls:
            low = min(p.z for p in path)
            for i, point in enumerate(path):
                if point.z <= low + .04:
                    diff = path[(i+1) % count] - path[i-1]
                    estimates.append((diff.y*direction.y - diff.x*direction.x)*fps/2)
        if len(estimates) >= 4 and median(estimates) > 0:
            speed = median(estimates)
            action["strideMeters"] = speed * count / fps
    speeds = []
    for key, points in paths.items():
        for i, (start, end) in enumerate(contacts(points, fps, speed, direction)):
            frames = (end-start) % count - 1
            if frames >= fps*.1:
                delta = points[(start+frames)%count] - points[start]
                travel = delta.y*direction.y - delta.x*direction.x
                speeds.append(travel*fps/frames)
            for event, frame in (("down", start), ("up", end)):
                action.pose_markers.new(f"support.{key}.{i}.{event}").frame = frame
    if speeds:
        action["strideMeters"] = median(speeds)*count/fps
    action["supportPoints"] = json.dumps({k:[b,list(v)] for k,(b,v) in landmarks.items()})


def annotations(action, fps):
    if "supportPoints" not in action:
        markers = {m.name:m.frame/fps for m in action.pose_markers}
        return {"markers":markers} if markers else {}
    points = json.loads(action["supportPoints"])
    duration = round(action.frame_range[1])
    groups = {}
    for marker in action.pose_markers:
        if not marker.name.startswith("support."):
            continue
        _, side, tag, group, event = marker.name.split(".")
        key = side+"."+tag
        if key not in points or event not in ("down", "up") or not 0 <= marker.frame <= duration:
            raise ValueError("Invalid contact " + marker.name)
        pair = groups.setdefault((key,group), {})
        if event in pair:
            raise ValueError("Duplicate contact " + marker.name)
        pair[event] = marker.frame
    support = []
    for (key,_), pair in sorted(groups.items()):
        if len(pair) != 2 or pair["down"] == pair["up"] or pair["down"] == duration:
            raise ValueError("Incomplete contact " + key)
        support.append({"point": key, "start": pair["down"]/fps, "end": pair["up"]/fps})
    stride = action["strideMeters"]
    if not isfinite(stride) or stride <= 0:
        raise ValueError("Invalid stride")
    return {"strideMeters": stride, "support": support, "travelAxis": list(action.get("travelAxis", [0, 1]))}


def transition(scene, rig, spec):
    """Key a fitted transition in the same armature, retaining editable source actions."""
    import bpy
    from math import pi, sin
    from mathutils import Quaternion
    from hashlib import sha256
    frames = spec["frames"]
    if not isinstance(frames, int) or not 2 <= frames <= 120 or spec["name"] in bpy.data.actions:
        raise ValueError("Invalid transition")
    def endpoint(name, at):
        source = bpy.data.actions[name]
        rig.animation_data_create().action = source
        rig.animation_data.action_slot = source.slots[0]
        scene.frame_set(round(source.frame_range[1] * at))
        return {bone.name: bone.matrix_basis.decompose() for bone in rig.pose.bones}
    first = endpoint(spec["from"], spec.get("fromPhase", 0))
    last = endpoint(spec["to"], spec.get("toPhase", 0))
    rig.animation_data.action = None
    action = bpy.data.actions.new(spec["name"])
    action.use_fake_user = True
    action.asset_mark()
    rig.animation_data.action = action
    previous = {}
    for frame in range(frames+1):
        t = frame / frames
        u = t*t*(3-2*t)
        for bone in rig.pose.bones:
            p, q, scale = first[bone.name]
            end, rotation, size = last[bone.name]
            bone.rotation_mode = "QUATERNION"
            bone.location = p.lerp(end, u)
            bone.scale = scale.lerp(size, u)
            turn = q.slerp(rotation, u)
            if bone.name in spec["arc"]:
                axis, degrees = spec["arc"][bone.name]
                turn = turn @ Quaternion({"X":(1,0,0), "Y":(0,1,0), "Z":(0,0,1)}[axis], degrees*pi/180*sin(pi*t))
            if bone.name in previous and turn.dot(previous[bone.name]) < 0:
                turn.negate()
            previous[bone.name] = turn
            bone.rotation_quaternion = turn
            for key in ("location","rotation_quaternion","scale"):
                bone.keyframe_insert(key,frame=frame,group=bone.name)
    recipe = json.dumps(spec,sort_keys=True)
    source = {"clip":action.name, "recipeSha256":sha256(recipe.encode()).hexdigest(),
              "recipe":spec,"authored":"resident_motion.py", "parents":[spec["from"],spec["to"]]}
    desc = {"name":action.name,"source":source,"loop":False,"rootMotion":"in-place",
            "durationSeconds":frames/scene.render.fps, "interpolation":"LINEAR"}
    if "marker" in spec:
        action.pose_markers.new(spec["marker"]).frame = frames
    action["motionBody"] = scene["motionBody"]
    action["motionSource"] = json.dumps(desc)
    action["recipe"] = recipe
    return action
