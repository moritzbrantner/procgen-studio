"""Editable correctives independent of the selected face and locomotion."""
import json


def author(scene, skin, names):
    if not names:
        return
    if len(set(names)) != len(names) or not set(names) <= {"Blink", "BrowRaise"}:
        raise ValueError("Invalid facial correctives")
    face = [o for o in skin if o.data.shape_keys and "eyes.lids.heavy" in o.data.shape_keys.key_blocks]
    eyes, = [o for o in face if o.name == "Eyes"]
    heights = [v.co.z for v in eyes.data.vertices]
    radius = (max(heights)-min(heights))/2
    seam = min(heights)+radius*.87
    for obj in face:
        keys = obj.data.shape_keys.key_blocks
        for name in names:
            source = keys["eyes.lids.heavy" if name == "Blink" else "brows.high"]
            delta = [v.co-b.co for v, b in zip(source.data, keys[0].data, strict=True)]
            if name == "Blink" and obj == eyes:
                # The upper and lower lid meet just below the pupil. Keep the
                # eye behind the closing skin throughout the blink.
                for change in delta:
                    change.y = radius*.65
            elif not any(v.length > 1e-5 for v in delta):
                continue
            elif name == "Blink":
                for change, v in zip(delta, keys[0].data, strict=True):
                    # The source lid sculpt supplies the painted region. Keep
                    # the outer loops soft and the lash edge on the lid.
                    if change.length > 1e-5:
                        falloff = min(1., max(0., 1.65-abs(v.co.z-seam)/radius*1.7))
                        change.z = (seam-v.co.z)*falloff
                        change.y = -radius*.15*falloff
            key = obj.shape_key_add(name=name, from_mix=False)
            for point, offset in zip(key.data, delta, strict=True):
                point.co += offset
    scene["motionCorrectives"] = json.dumps(names)


def fit(obj, names):
    keys = obj.data.shape_keys.key_blocks
    corrections = {}
    for name in names:
        if name in keys:
            keys[name].value = 0.
            corrections[name] = [p.co-b.co for p, b in zip(keys[name].data, keys[0].data, strict=True)]
    fitted = obj.shape_key_add(name="Fitted", from_mix=True)
    coords = [v.co.copy() for v in fitted.data]
    obj.shape_key_clear()
    for v, co in zip(obj.data.vertices, coords, strict=True):
        v.co = co
    obj.data.update()
    if corrections:
        obj.shape_key_add(name="Basis", from_mix=False)
        for name, changes in corrections.items():
            key = obj.shape_key_add(name=name, from_mix=False)
            for point, change in zip(key.data, changes, strict=True):
                point.co += change
