"""Unit tests for plan_convert: run with `python3 server/test_convert.py`."""
from __future__ import annotations

import json
import math
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from plan_convert import ALLOWED_CATEGORIES, CATALOG, THEME, convert_fprec_to_plan  # noqa: E402


def point_in_polygon(pt, poly):
    x, y = pt
    inside = False
    for i, p in enumerate(poly):
        q = poly[i - 1]
        if (p[1] > y) != (q[1] > y):
            cross_x = (q[0] - p[0]) * (y - p[1]) / (q[1] - p[1]) + p[0]
            if x < cross_x:
                inside = not inside
    return inside


def furniture_rect(item):
    w, d = item["width"], item["depth"]
    if item["rotation"] % 180 == 90:
        w, d = d, w
    x, y = item["x"], item["y"]
    return (x - w / 2, y - d / 2, x + w / 2, y + d / 2)


def fixture():
    return {
        "schema": "fprec/0.2",
        "units": "mm",
        "image": {"file": "fixture.png"},
        "level": {
            "id": "L1", "wall_height_mm": 2850,
            "walls": [
                {"id": "W1", "a": [0, 0], "b": [9000, 0], "thickness": 240, "kind": "exterior"},
                {"id": "W2", "a": [9000, 0], "b": [9000, 7000], "thickness": 240, "kind": "exterior"},
                {"id": "W3", "a": [9000, 7000], "b": [0, 7000], "thickness": 240, "kind": "exterior"},
                {"id": "W4", "a": [0, 7000], "b": [0, 0], "thickness": 240, "kind": "exterior"},
                {"id": "W5", "a": [4500, 0], "b": [4500, 7000], "thickness": 120, "kind": "interior"},
                {"id": "W6", "a": [0, 4500], "b": [9000, 4500], "thickness": 120, "kind": "interior"},
            ],
            "openings": [
                {"id": "O1", "type": "window", "host_wall": "W2",
                 "a": [9000, 1000], "b": [9000, 1900], "width": 900,
                 "height": 2300, "sill": 900},
                {"id": "O2", "type": "opening", "host_wall": "W1",
                 "a": [1200, 0], "b": [2000, 0], "width": 800,
                 "height": 2100, "sill": 0},
                {"id": "O3", "type": "window", "host_wall": "missing",
                 "a": [4500, 2500], "b": [4500, 3300], "width": 800,
                 "height": 2300, "sill": 900},
            ],
            "rooms": [
                {"id": "R1", "label": "客厅", "category": "living",
                 "area_m2": 16, "polygon": [[200, 200], [4400, 200], [4400, 4400], [200, 4400]]},
                {"id": "R2", "label": "主卧", "category": "bedroom",
                 "area_m2": 16, "polygon": [[4600, 200], [8800, 200], [8800, 4400], [4600, 4400]]},
                {"id": "R3", "label": "厨房", "category": "kitchen",
                 "area_m2": 8, "polygon": [[200, 4700], [4400, 4700], [4400, 6900], [200, 6900]]},
                {"id": "R4", "label": "卫生间", "category": "unknown",
                 "area_m2": 8, "polygon": [[4600, 4700], [8800, 4700], [8800, 6900], [4600, 6900]]},
                {"id": "R5", "label": "无效房间", "category": "other", "polygon": [[0, 0], [1, 1]]},
            ],
        },
    }


class ConvertTests(unittest.TestCase):
    def test_schema_and_ranges(self):
        plan = convert_fprec_to_plan(fixture(), name="测试户型")
        self.assertEqual(plan["version"], 4)
        self.assertEqual(plan["name"], "测试户型")
        self.assertEqual(plan["theme"], THEME)
        self.assertEqual(plan["settings"]["units"], "mm")
        self.assertEqual(plan["settings"]["wallHeight"], 2850)
        self.assertEqual(plan["settings"]["activeLevelId"], "L1")
        self.assertEqual(plan["levels"],
                         [{"id": "L1", "name": "1F", "elevation": 0, "height": 2850}])
        self.assertEqual(len(plan["walls"]), 6)
        self.assertEqual(len(plan["rooms"]), 4)  # degenerate polygon dropped
        self.assertEqual(plan["walls"][0]["kind"], "exterior")
        self.assertEqual(plan["walls"][4]["kind"], "interior")
        self.assertEqual(plan["walls"][0]["levelId"], "L1")
        self.assertEqual(plan["walls"][0]["baseboard"],
                         {"enabled": True, "height": 90, "color": None})
        self.assertTrue(all(40 <= w["thickness"] <= 600 for w in plan["walls"]))
        self.assertTrue(all(o["levelId"] == "L1" for o in plan["rooms"]))
        self.assertTrue(all(o["levelId"] == "L1" for o in plan["furniture"]))

        wall_map = {w["id"]: w for w in plan["walls"]}
        self.assertEqual(len(plan["openings"]), 3)
        for opening in plan["openings"]:
            self.assertIn(opening["wallId"], wall_map)
            self.assertEqual(opening["levelId"], "L1")
            self.assertIn(opening["type"], ("window", "door"))
            wall = wall_map[opening["wallId"]]
            length = math.dist(wall["a"], wall["b"])
            self.assertGreaterEqual(opening["t"], 0)
            self.assertLessEqual(opening["t"], length)
            self.assertGreaterEqual(opening["t"] - opening["width"] / 2, -0.01)
            self.assertLessEqual(opening["t"] + opening["width"] / 2, length + 0.01)
            self.assertTrue(200 <= opening["width"] <= min(4000, length))
            self.assertTrue(300 <= opening["height"] <= 2800)
            self.assertTrue(0 <= opening["sill"] <= 2000)
            self.assertLessEqual(opening["sill"] + opening["height"], wall["height"] + 0.01)
        self.assertEqual(plan["openings"][0]["t"], 1450.0)
        self.assertEqual(plan["openings"][0]["type"], "window")
        self.assertEqual(plan["openings"][1]["type"], "door")
        self.assertEqual(plan["openings"][1]["sill"], 0)
        for room in plan["rooms"]:
            self.assertIn(room["category"], ALLOWED_CATEGORIES)
            self.assertGreaterEqual(len(room["polygon"]), 3)
            self.assertNotIn("area_m2", room)

    def test_furniture_valid_and_inside_rooms(self):
        plan = convert_fprec_to_plan(fixture())
        self.assertTrue(plan["furniture"])
        by_room = {}
        for item in plan["furniture"]:
            self.assertIn(item["type"], CATALOG)
            self.assertEqual(item["levelId"], "L1")
            self.assertIn(item["rotation"], (0, 90, 180, 270))
            self.assertTrue(100 <= item["width"] <= CATALOG[item["type"]][0])
            self.assertTrue(100 <= item["depth"] <= CATALOG[item["type"]][1])
            self.assertGreaterEqual(item["height"], 50)
            rect = furniture_rect(item)
            matched = [r for r in plan["rooms"]
                       if point_in_polygon((item["x"], item["y"]), r["polygon"])
                       and all(point_in_polygon(p, r["polygon"]) for p in (
                           (rect[0], rect[1]), (rect[2], rect[1]),
                           (rect[2], rect[3]), (rect[0], rect[3])))]
            self.assertTrue(matched, "%s at %s is outside every room" %
                            (item["type"], (item["x"], item["y"])))
            by_room.setdefault(matched[0]["id"], []).append(item)

        expected = {
            "R1": {"sofa", "sofa3", "coffee", "tvcab", "rug", "plant"},
            "R2": {"bed15", "bed18", "nightstand", "wardrobe"},
            "R3": {"counter", "fridge"},
            "R4": {"toilet", "basin", "shower"},
        }
        for room_id, types in expected.items():
            placed = {item["type"] for item in by_room.get(room_id, [])}
            self.assertTrue(types.intersection(placed), "%s: %s" % (room_id, placed))

        for items in by_room.values():
            blockers = [furniture_rect(i) for i in items if i["type"] != "rug"]
            for idx, first in enumerate(blockers):
                for second in blockers[idx + 1:]:
                    overlap_x = min(first[2], second[2]) - max(first[0], second[0])
                    overlap_y = min(first[3], second[3]) - max(first[1], second[1])
                    self.assertFalse(overlap_x > 1 and overlap_y > 1,
                                     "furniture overlap: %s / %s" % (first, second))

    def test_empty_input(self):
        plan = convert_fprec_to_plan({})
        self.assertEqual(plan["version"], 4)
        self.assertEqual(plan["walls"], [])
        self.assertEqual(plan["openings"], [])
        self.assertEqual(plan["rooms"], [])
        self.assertEqual(plan["furniture"], [])
        self.assertEqual(plan["settings"]["wallHeight"], 2800)
        self.assertEqual(plan["settings"]["activeLevelId"], "L1")
        self.assertEqual(plan["levels"],
                         [{"id": "L1", "name": "1F", "elevation": 0, "height": 2800}])
        with self.assertRaises(ValueError):
            convert_fprec_to_plan([])

    def test_multi_level_conversion(self):
        data = fixture()
        second = json.loads(json.dumps(data.pop("level")))
        second["name"] = "LOFT 2F"
        second["wall_height_mm"] = 2600
        data["levels"] = [json.loads(json.dumps(second)), second]
        data["levels"][0]["name"] = "1F"
        data["levels"][0]["wall_height_mm"] = 2850
        plan = convert_fprec_to_plan(data, name="双层")

        self.assertEqual([lv["id"] for lv in plan["levels"]], ["L1", "L2"])
        self.assertEqual([lv["elevation"] for lv in plan["levels"]], [0, 3050])
        self.assertEqual([lv["height"] for lv in plan["levels"]], [2850, 2600])
        self.assertEqual(plan["settings"]["activeLevelId"], "L1")
        self.assertEqual(plan["settings"]["wallHeight"], 2850)
        for key in ("walls", "openings", "rooms", "furniture"):
            levels = {obj["levelId"] for obj in plan[key]}
            self.assertEqual(levels, {"L1", "L2"}, key)
            ids = [obj["id"] for obj in plan[key]]
            self.assertEqual(len(ids), len(set(ids)), key + " ids must be unique")

        wall_map = {w["id"]: w for w in plan["walls"]}
        for opening in plan["openings"]:
            self.assertEqual(wall_map[opening["wallId"]]["levelId"], opening["levelId"])
        for item in plan["furniture"]:
            same_level_rooms = [r for r in plan["rooms"] if r["levelId"] == item["levelId"]]
            self.assertTrue(any(point_in_polygon((item["x"], item["y"]), r["polygon"])
                                for r in same_level_rooms),
                            "%s must stay on its own level" % item["id"])

    def test_bundled_samples(self):
        samples = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                               "samples")
        for stem in ("example", "example2", "example4"):
            path = os.path.join(samples, stem + ".json")
            if not os.path.isfile(path):
                continue
            with self.subTest(sample=stem):
                with open(path, "r", encoding="utf-8") as fh:
                    plan = json.load(fh)
                self.assertEqual(plan["version"], 3)
                self.assertEqual(plan["theme"], THEME)
                self.assertTrue(plan["walls"] and plan["rooms"])
                self.assertTrue(all(item["type"] in CATALOG for item in plan["furniture"]))
                for item in plan["furniture"]:
                    rect = furniture_rect(item)
                    self.assertTrue(any(
                        point_in_polygon((item["x"], item["y"]), room["polygon"])
                        and all(point_in_polygon(p, room["polygon"]) for p in (
                            (rect[0], rect[1]), (rect[2], rect[1]),
                            (rect[2], rect[3]), (rect[0], rect[3])))
                        for room in plan["rooms"]), item["id"])
                self.assertLess(os.path.getsize(path), 200 * 1024)


if __name__ == "__main__":
    unittest.main(verbosity=2)
