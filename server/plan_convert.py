"""Convert fprec v0.2 recognition JSON into the Museroom plan schema (v3).

Pure standard-library Python so unit tests can import this module directly.
All coordinates and dimensions are millimetres.
"""
from __future__ import annotations

import datetime as _dt
import math
from typing import Any, Dict, List, Optional, Sequence, Tuple

Point = List[float]
Rect = Tuple[float, float, float, float]  # x0, y0, x1, y1

THEME = {
    "id": "cream", "name": "奶油风", "wall": "#F2EBDD", "floor": "#D9B98C",
    "wood": "#B98A56", "fabric": "#C8B7A4", "metal": "#C9C4BC",
    "accent": "#C97B63", "dark": "#3B3733", "white": "#FBF9F5",
    "plant": "#5F7A55", "glass": "#BBD9D8",
}

# Defaults mirror js/catalog.js (the catalogue itself is not modified/read at runtime).
CATALOG = {
    "sofa": (2000, 900, 820), "sofa3": (2600, 950, 820),
    "coffee": (1200, 650, 420), "tvcab": (1800, 420, 480),
    "tv": (1400, 80, 820), "armchair": (850, 850, 800),
    "rug": (2400, 1700, 20), "plant": (500, 500, 1400),
    "floorlamp": (400, 400, 1550),
    "bed15": (1500, 2000, 500), "bed18": (1800, 2000, 500),
    "nightstand": (450, 400, 520), "wardrobe": (1800, 600, 2400),
    "dresser": (1200, 450, 750),
    "dining4": (1400, 850, 750), "dining6": (1800, 950, 750),
    "chair": (450, 480, 850),
    "counter": (2400, 600, 900), "island": (1600, 800, 900),
    "fridge": (700, 700, 1900), "washer": (600, 600, 850),
    "desk": (1400, 700, 750), "officechair": (600, 600, 1100),
    "bookshelf": (1000, 350, 2000),
    "toilet": (380, 700, 400), "basin": (800, 500, 850),
    "bathtub": (1700, 750, 550), "shower": (900, 900, 2000),
    "aircon": (900, 250, 300), "sideboard": (1200, 400, 900),
}

ALLOWED_CATEGORIES = ("living", "bedroom", "kitchen", "dining", "study", "bath", "other")
CATEGORY_KEYWORDS = (
    ("living", ("客厅", "起居", "living", "lounge")),
    ("bedroom", ("卧室", "主卧", "次卧", "卧房", "客卧", "bed", "sleep")),
    ("kitchen", ("厨房", "厨", "kitchen", "cook")),
    ("dining", ("餐厅", "饭厅", "dining", "dinner")),
    ("study", ("书房", "办公", "study", "office")),
    ("bath", ("卫生间", "卫浴", "浴室", "洗手间", "厕所", "bath", "wc", "toilet")),
)
RAW_CATEGORY_MAP = {
    "living": "living", "bedroom": "bedroom", "kitchen": "kitchen",
    "dining": "dining", "study": "study", "bathroom": "bath",
    "bath": "bath", "balcony": "other", "storage": "other",
    "entry": "other", "corridor": "other", "unknown": "other", "other": "other",
}
SCALES = (1.0, 0.85, 0.7, 0.55, 0.45)


# --------------------------------------------------------------------------- #
# Small numeric / geometry helpers
# --------------------------------------------------------------------------- #
def _num(value: Any, default: Optional[float] = None) -> Optional[float]:
    try:
        v = float(value)
    except (TypeError, ValueError):
        return default
    return v if math.isfinite(v) else default


def _clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


def _point(raw: Any) -> Optional[Point]:
    if not isinstance(raw, (list, tuple)) or len(raw) < 2:
        return None
    x, y = _num(raw[0]), _num(raw[1])
    if x is None or y is None:
        return None
    return [round(x, 1), round(y, 1)]


def _dist(a: Sequence[float], b: Sequence[float]) -> float:
    return math.hypot(a[0] - b[0], a[1] - b[1])


def _cross(a: Sequence[float], b: Sequence[float], c: Sequence[float]) -> float:
    return (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])


def _signed_area(poly: Sequence[Point]) -> float:
    total = 0.0
    for i, p in enumerate(poly):
        q = poly[i - 1]
        total += (q[0] + p[0]) * (q[1] - p[1])
    return total / 2.0


def _polygon_area(poly: Sequence[Point]) -> float:
    return abs(_signed_area(poly))


def _simplify_polygon(raw: Any, max_points: int = 96) -> List[Point]:
    pts: List[Point] = []
    if isinstance(raw, (list, tuple)):
        for p in raw:
            q = _point(p)
            if q is not None and (not pts or q != pts[-1]):
                pts.append(q)
    if len(pts) > 1 and pts[0] == pts[-1]:
        pts.pop()
    if len(pts) < 3:
        return []

    changed = True
    while changed and len(pts) > 3:
        changed = False
        for i in range(len(pts)):
            a, b, c = pts[i - 1], pts[i], pts[(i + 1) % len(pts)]
            straight = abs(_cross(a, b, c)) < 2.0 and (
                (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]) >= 0)
            if straight or _dist(a, b) < 1.0 or _dist(b, c) < 1.0:
                pts.pop(i)
                changed = True
                break

    if _polygon_area(pts) < 1e4:  # 0.01 m2: degenerate polygon
        return []
    while len(pts) > max_points:  # keep sample JSON compact
        idx = min(range(len(pts)), key=lambda i: abs(_cross(
            pts[i - 1], pts[i], pts[(i + 1) % len(pts)])))
        pts.pop(idx)
    return pts


def _point_in_polygon(pt: Sequence[float], poly: Sequence[Point]) -> bool:
    inside = False
    x, y = pt[0], pt[1]
    for i, p in enumerate(poly):
        q = poly[i - 1]
        if (p[1] > y) != (q[1] > y):
            cross_x = (q[0] - p[0]) * (y - p[1]) / (q[1] - p[1]) + p[0]
            if x < cross_x:
                inside = not inside
    return inside


def _point_segment_distance(pt: Sequence[float], a: Sequence[float],
                            b: Sequence[float]) -> float:
    dx, dy = b[0] - a[0], b[1] - a[1]
    length2 = dx * dx + dy * dy
    if length2 <= 0:
        return _dist(pt, a)
    t = _clamp(((pt[0] - a[0]) * dx + (pt[1] - a[1]) * dy) / length2, 0.0, 1.0)
    return _dist(pt, (a[0] + t * dx, a[1] + t * dy))


def _boundary_distance(pt: Sequence[float], poly: Sequence[Point]) -> float:
    return min(_point_segment_distance(pt, poly[i - 1], poly[i]) for i in range(len(poly)))


def _bbox(poly: Sequence[Point]) -> Dict[str, float]:
    min_x = min(p[0] for p in poly)
    max_x = max(p[0] for p in poly)
    min_y = min(p[1] for p in poly)
    max_y = max(p[1] for p in poly)
    return {
        "minX": min_x, "maxX": max_x, "minY": min_y, "maxY": max_y,
        "cx": (min_x + max_x) / 2.0, "cy": (min_y + max_y) / 2.0,
        "w": max_x - min_x, "h": max_y - min_y,
    }


def _guess_category(label: str, raw_category: Any = None) -> str:
    text = (label + " " + str(raw_category or "")).lower()
    for category, keywords in CATEGORY_KEYWORDS:
        if any(keyword.lower() in text for keyword in keywords):
            return category
    mapped = RAW_CATEGORY_MAP.get(str(raw_category or "").lower())
    return mapped if mapped in ALLOWED_CATEGORIES else "other"


def _unique_id(raw: Any, prefix: str, used: set) -> str:
    base = str(raw).strip() if raw is not None else ""
    if not base:
        base = prefix
    candidate = base
    n = 2
    while candidate in used:
        candidate = "%s-%d" % (base, n)
        n += 1
    used.add(candidate)
    return candidate


def _now_string(now: Optional[_dt.datetime]) -> str:
    now = now or _dt.datetime.now(_dt.timezone.utc)
    return now.replace(microsecond=0).isoformat().replace("+00:00", "Z")


# --------------------------------------------------------------------------- #
# Furniture layout heuristics
# --------------------------------------------------------------------------- #
Item = Tuple[str, float, float, int, bool]  # type, nx, ny, preferred rotation, blocking


def _preset_items(category: str, area: float, box: Dict[str, float]) -> List[Item]:
    wide = box["w"] >= box["h"]
    along_x = 0 if wide else 90
    if category == "living":
        sofa = "sofa3" if area >= 15 and box["w"] >= 3000 else "sofa"
        if wide:
            items: List[Item] = [
                (sofa, 0.5, 0.78, along_x, True),
                ("coffee", 0.5, 0.48, along_x, True),
                ("tvcab", 0.5, 0.20, along_x, True),
                ("rug", 0.5, 0.50, along_x, False),
                ("plant", 0.10, 0.12, 0, True),
            ]
        else:
            items = [
                (sofa, 0.80, 0.5, along_x, True),
                ("coffee", 0.48, 0.5, along_x, True),
                ("tvcab", 0.18, 0.5, along_x, True),
                ("rug", 0.5, 0.5, along_x, False),
                ("plant", 0.12, 0.10, 0, True),
            ]
        if area >= 18:
            items.append(("floorlamp", 0.88 if wide else 0.86, 0.86, 0, True))
        return items

    if category == "bedroom":
        bed = "bed18" if area >= 13 and max(box["w"], box["h"]) >= 3400 else "bed15"
        if wide:
            items = [
                (bed, 0.5, 0.28, 0, True),
                ("nightstand", 0.18, 0.28, 0, True),
                ("nightstand", 0.82, 0.28, 0, True),
                ("wardrobe", 0.5, 0.86, 0, True),
            ]
        else:
            items = [
                (bed, 0.72, 0.5, 90, True),
                ("nightstand", 0.72, 0.14, 0, True),
                ("nightstand", 0.72, 0.86, 0, True),
                ("wardrobe", 0.16, 0.5, 90, True),
            ]
        if area >= 16:
            items.append(("dresser", 0.88 if wide else 0.12, 0.12, 0, True))
        return items

    if category == "kitchen":
        if wide:
            items = [
                ("counter", 0.5, 0.16, 0, True),
                ("fridge", 0.10, 0.55, 0, True),
                ("washer", 0.88, 0.84, 0, True),
            ]
        else:
            items = [
                ("counter", 0.16, 0.5, 90, True),
                ("fridge", 0.82, 0.16, 0, True),
                ("washer", 0.82, 0.82, 0, True),
            ]
        if area >= 12:
            items.insert(1, ("island", 0.5, 0.56, along_x, True))
        return items

    if category == "dining":
        table = "dining6" if area >= 14 else "dining4"
        items: List[Item] = [(table, 0.5, 0.5, along_x, True)]
        if wide:
            spots = [(0.22, 0.5), (0.78, 0.5), (0.38, 0.18), (0.62, 0.18),
                     (0.38, 0.82), (0.62, 0.82)]
            chair_rot = 90
        else:
            spots = [(0.5, 0.18), (0.5, 0.82), (0.18, 0.38), (0.18, 0.62),
                     (0.82, 0.38), (0.82, 0.62)]
            chair_rot = 0
        count = 6 if table == "dining6" else 4
        items.extend(("chair", x, y, chair_rot, True) for x, y in spots[:count])
        return items

    if category == "study":
        if wide:
            items = [
                ("desk", 0.5, 0.20, 0, True),
                ("officechair", 0.5, 0.48, 0, True),
                ("bookshelf", 0.12, 0.80, 0, True),
            ]
        else:
            items = [
                ("desk", 0.24, 0.5, 90, True),
                ("officechair", 0.52, 0.5, 0, True),
                ("bookshelf", 0.84, 0.16, 90, True),
            ]
        return items

    if category == "bath":
        if wide:
            items = [
                ("toilet", 0.16, 0.22, 90, True),
                ("basin", 0.82, 0.20, 0, True),
                ("shower", 0.82, 0.78, 0, True),
            ]
        else:
            items = [
                ("toilet", 0.22, 0.14, 0, True),
                ("basin", 0.22, 0.52, 0, True),
                ("shower", 0.70, 0.80, 0, True),
            ]
        return items

    return [("plant", 0.16, 0.16, 0, True)] if area >= 4 else []


def _candidate_points(box: Dict[str, float], nx: float, ny: float) -> List[Point]:
    prefer_x = box["minX"] + nx * box["w"]
    prefer_y = box["minY"] + ny * box["h"]
    step = max(180.0, min(box["w"], box["h"]) / 7.0)
    offsets = [(0.0, 0.0)]
    for radius in (1, 2, 3):
        r = radius * step
        offsets.extend([(r, 0), (-r, 0), (0, r), (0, -r),
                        (r, r), (r, -r), (-r, r), (-r, -r)])
    raw = [(prefer_x + dx, prefer_y + dy) for dx, dy in offsets]
    for fx in (0.15, 0.35, 0.5, 0.65, 0.85):
        for fy in (0.15, 0.35, 0.5, 0.65, 0.85):
            raw.append((box["minX"] + fx * box["w"], box["minY"] + fy * box["h"]))

    out: List[Point] = []
    seen = set()
    for x, y in raw:
        x = _clamp(x, box["minX"], box["maxX"])
        y = _clamp(y, box["minY"], box["maxY"])
        key = (round(x), round(y))
        if key in seen:
            continue
        seen.add(key)
        out.append([x, y])
    out.sort(key=lambda p: ((p[0] - prefer_x) ** 2 + (p[1] - prefer_y) ** 2,
                            p[0], p[1]))
    return out


def _rect_bounds(cx: float, cy: float, fw: float, fd: float, rotation: int) -> Rect:
    if rotation % 180 == 90:
        hx, hy = fd / 2.0, fw / 2.0
    else:
        hx, hy = fw / 2.0, fd / 2.0
    return (cx - hx, cy - hy, cx + hx, cy + hy)


def _rect_valid(rect: Rect, poly: Sequence[Point], blockers: Sequence[Rect],
                clearance: float, gap: float) -> bool:
    x0, y0, x1, y1 = rect
    samples = [
        (x0, y0), (x1, y0), (x1, y1), (x0, y1),
        ((x0 + x1) / 2, y0), (x1, (y0 + y1) / 2),
        ((x0 + x1) / 2, y1), (x0, (y0 + y1) / 2),
        ((x0 + x1) / 2, (y0 + y1) / 2),
    ]
    for pt in samples:
        if not _point_in_polygon(pt, poly):
            return False
        if clearance > 0 and _boundary_distance(pt, poly) < clearance:
            return False
    for other in blockers:
        if (min(x1, other[2]) - max(x0, other[0]) > -gap and
                min(y1, other[3]) - max(y0, other[1]) > -gap):
            return False
    return True


def _auto_furnish(rooms: Sequence[Dict[str, Any]], level_id: str = "L1") -> List[Dict[str, Any]]:
    furniture: List[Dict[str, Any]] = []
    seq = 0
    for room in rooms:
        poly = room["polygon"]
        box = _bbox(poly)
        if box["w"] < 1200 or box["h"] < 1200:
            continue
        area = max(_polygon_area(poly) / 1e6, _num(room.get("area_m2"), 0.0) or 0.0)
        items = _preset_items(room["category"], area, box)
        if not items:
            continue
        blockers: List[Rect] = []
        clearance = _clamp(min(box["w"], box["h"]) * 0.025, 25.0, 120.0)
        gap = 30.0
        for typ, nx, ny, rotation, blocking in items:
            definition = CATALOG.get(typ)
            if not definition:
                continue
            candidates = _candidate_points(box, nx, ny)
            rotations = (rotation, 90 if rotation == 0 else 0)
            placed = False
            for scale in SCALES:
                width = round(definition[0] * scale, 1)
                depth = round(definition[1] * scale, 1)
                height = max(50.0, round(definition[2] * scale, 1))
                for rot in rotations:
                    for cx, cy in candidates:
                        rect = _rect_bounds(cx, cy, width, depth, rot)
                        if not _rect_valid(rect, poly, blockers, clearance, gap):
                            continue
                        seq += 1
                        furniture.append({
                            "id": "f-%s-%d" % (room["id"], seq),
                            "type": typ,
                            "levelId": level_id,
                            "x": round(cx, 1), "y": round(cy, 1),
                            "rotation": rot,
                            "width": width, "depth": depth, "height": height,
                            "color": None, "locked": False,
                        })
                        if blocking:  # rugs intentionally sit under other items
                            blockers.append(rect)
                        placed = True
                        break
                    if placed:
                        break
                if placed:
                    break
    return furniture


# --------------------------------------------------------------------------- #
# Public conversion entry point
# --------------------------------------------------------------------------- #
def convert_fprec_to_plan(data: Dict[str, Any], name: Optional[str] = None,
                          now: Optional[_dt.datetime] = None) -> Dict[str, Any]:
    """Convert an fprec document (all levels) to a complete multi-level plan."""
    if not isinstance(data, dict):
        raise ValueError("fprec JSON must be an object")
    raw_levels: List[Dict[str, Any]] = []
    if isinstance(data.get("levels"), list):
        raw_levels = [lv for lv in data["levels"] if isinstance(lv, dict)]
    elif isinstance(data.get("level"), dict):
        raw_levels = [data["level"]]

    image = data.get("image") if isinstance(data.get("image"), dict) else {}
    file_name = str(image.get("file") or "")
    default_name = file_name.rsplit(".", 1)[0] if file_name else "识别户型"
    plan_name = str(name).strip() if name is not None else default_name
    plan_name = plan_name[:60] or "识别户型"

    levels: List[Dict[str, Any]] = []
    walls: List[Dict[str, Any]] = []
    openings: List[Dict[str, Any]] = []
    rooms: List[Dict[str, Any]] = []
    furniture: List[Dict[str, Any]] = []
    wall_ids: set = set()
    opening_ids: set = set()
    room_ids: set = set()
    elevation = 0

    for level_index, level in enumerate(raw_levels):
        level_id = "L%d" % (level_index + 1)
        wall_height = int(_clamp(_num(level.get("wall_height_mm"), 2800) or 2800, 1800, 5000))
        level_name = str(level.get("name") or ("1F" if level_index == 0 else "LOFT %d" % level_index))
        levels.append({
            "id": level_id,
            "name": level_name.strip()[:20] or "第 %d 层" % (level_index + 1),
            "elevation": elevation,
            "height": wall_height,
        })
        elevation += wall_height + 200  # 200mm 楼板

        # 每层单独建立宿主墙索引；跨层同名墙 id 通过全局去重保证唯一。
        host_lookup: Dict[str, Dict[str, Any]] = {}
        host_infos: List[Dict[str, Any]] = []
        for index, raw in enumerate(level.get("walls") or []):
            if not isinstance(raw, dict):
                continue
            a, b = _point(raw.get("a")), _point(raw.get("b"))
            if a is None or b is None or _dist(a, b) < 10:
                continue
            wall_id = _unique_id(raw.get("id"), "w%d" % (index + 1), wall_ids)
            length = _dist(a, b)
            wall = {
                "id": wall_id, "levelId": level_id, "a": a, "b": b,
                "thickness": round(_clamp(_num(raw.get("thickness"), 200) or 200, 40, 600), 1),
                "height": wall_height,
                "kind": "exterior" if raw.get("kind") == "exterior" else "interior",
                "color": None,
                "baseboard": {"enabled": True, "height": 90, "color": None},
                "panels": [],
            }
            walls.append(wall)
            info = {"wall": wall, "length": length}
            host_infos.append(info)
            if raw.get("id") is not None:
                host_lookup[str(raw.get("id"))] = info
            host_lookup[str(index)] = info

        for index, raw in enumerate(level.get("openings") or []):
            if not isinstance(raw, dict):
                continue
            a, b = _point(raw.get("a")), _point(raw.get("b"))
            if a is None or b is None:
                continue
            mid = ((a[0] + b[0]) / 2.0, (a[1] + b[1]) / 2.0)
            host = host_lookup.get(str(raw.get("host_wall")))
            if host is None:  # tolerate missing/incorrect host ids
                host = min(host_infos, key=lambda info: _point_segment_distance(
                    mid, info["wall"]["a"], info["wall"]["b"]), default=None)
            if host is None:
                continue
            wall, wall_len = host["wall"], host["length"]
            if wall_len < 220:
                continue
            dx, dy = wall["b"][0] - wall["a"][0], wall["b"][1] - wall["a"][1]
            t = ((mid[0] - wall["a"][0]) * dx + (mid[1] - wall["a"][1]) * dy) / (wall_len ** 2)
            t = _clamp(t, 0.0, 1.0) * wall_len
            typ = "window" if raw.get("type") == "window" else "door"
            default_height = 1500 if typ == "window" else 2100
            default_sill = 900 if typ == "window" else 0
            width = _clamp(_num(raw.get("width"), 900) or 900, 200,
                           min(4000.0, max(200.0, wall_len - 20.0)))
            t = _clamp(t, width / 2.0, max(width / 2.0, wall_len - width / 2.0))
            sill = _clamp(_num(raw.get("sill"), default_sill) or 0, 0,
                          max(0.0, min(2000.0, wall_height - 300.0)))
            if typ == "door":
                sill = 0.0
            height = _clamp(_num(raw.get("height"), default_height) or default_height,
                            300, min(2800.0, max(300.0, wall_height - sill)))
            openings.append({
                "id": _unique_id(raw.get("id"), "o%d" % (index + 1), opening_ids),
                "levelId": level_id, "wallId": wall["id"], "t": round(t, 1),
                "width": round(width, 1), "height": round(height, 1),
                "sill": round(sill, 1), "type": typ,
                "color": None, "frameColor": None, "panes": 2,
            })

        level_rooms: List[Dict[str, Any]] = []
        for index, raw in enumerate(level.get("rooms") or []):
            if not isinstance(raw, dict):
                continue
            poly = _simplify_polygon(raw.get("polygon"))
            if len(poly) < 3:
                continue
            label = str(raw.get("label") or "").strip()[:24] or "房间 %d" % (index + 1)
            room = {
                "id": _unique_id(raw.get("id"), "r%d" % (index + 1), room_ids),
                "levelId": level_id,
                "name": label,
                "category": _guess_category(label, raw.get("category")),
                "polygon": poly,
                "floorColor": None,
                "area_m2": _num(raw.get("area_m2"), 0.0) or 0.0,  # internal, stripped below
            }
            level_rooms.append(room)
            rooms.append(room)

        furniture.extend(_auto_furnish(level_rooms, level_id))

    if not levels:  # 空结果也给出一个可编辑的默认楼层
        levels = [{"id": "L1", "name": "1F", "elevation": 0, "height": 2800}]
    for room in rooms:
        room.pop("area_m2", None)

    return {
        "version": 4,
        "id": str(data.get("id") or "plan-fprec"),
        "name": plan_name,
        "createdAt": _now_string(now),
        "updatedAt": _now_string(now),
        "theme": dict(THEME),
        "settings": {
            "grid": 100, "snap": True, "units": "mm",
            "wallHeight": levels[0]["height"], "activeLevelId": levels[0]["id"],
        },
        "levels": levels,
        "walls": walls,
        "openings": openings,
        "rooms": rooms,
        "furniture": furniture,
    }


# Short alias for callers/tests.
convert = convert_fprec_to_plan


def main(argv: Optional[Sequence[str]] = None) -> int:
    import argparse
    import json
    import sys

    parser = argparse.ArgumentParser(description="fprec JSON -> Museroom plan JSON")
    parser.add_argument("input", help="fprec JSON file")
    parser.add_argument("-o", "--output", help="output plan JSON (default: stdout)")
    args = parser.parse_args(argv)
    with open(args.input, "r", encoding="utf-8") as fh:
        plan = convert_fprec_to_plan(json.load(fh))
    text = json.dumps(plan, ensure_ascii=False, indent=2)
    if args.output:
        with open(args.output, "w", encoding="utf-8") as fh:
            fh.write(text + "\n")
    else:
        print(text)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
