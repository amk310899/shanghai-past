#!/usr/bin/env python3
"""Вливает файл выгрузки из приложения в базу сайта.

Запуск из корня репозитория:
    python3 tools/import_contribution.py путь/к/shanghai-past_Имя_2026-12-01.json

Что делает:
  * фото к существующему месту сохраняет в img/<город>/<id>-now.jpg
    и прописывает его как современный снимок (с пометкой, что ракурс совмещён);
  * предложенное новое место добавляет в конец data/<город>.json
    с пометкой "draft": true. Такое место нужно дописать руками
    (история, точное место съёмки) и убрать пометку.
Прежний современный снимок не удаляется, а переименовывается в <id>-now-prev.jpg.
"""
import base64
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def save_image(data_url, path):
    m = re.match(r"data:image/\w+;base64,(.+)", data_url or "", re.S)
    if not m:
        return False
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(base64.b64decode(m.group(1)))
    return True


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    pack = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
    if pack.get("format") != "shanghai-past-contribution":
        sys.exit("Это не файл выгрузки приложения")
    city = pack.get("city", "shanghai")
    data_path = ROOT / "data" / f"{city}.json"
    data = json.loads(data_path.read_text(encoding="utf-8"))
    by_id = {p["id"]: p for p in data["points"]}
    done = 0

    for item in pack["items"]:
        author = item.get("author") or pack.get("author") or "автор не указан"
        year = (item.get("created") or "")[:4]
        if item.get("kind") == "photo" and item.get("pointId") in by_id:
            p = by_id[item["pointId"]]
            target = ROOT / "img" / city / f"{p['id']}-now.jpg"
            if target.exists():
                target.replace(target.with_name(f"{p['id']}-now-prev.jpg"))
            if save_image(item.get("img"), target):
                p["now"] = {
                    "src": f"img/{city}/{p['id']}-now.jpg", "year": year, "credit": author,
                    "license": "фото участника проекта", "source": "", "aligned": True,
                }
                # Если участник снимал с компасом и геолокацией, сохраняем их как подсказку
                if item.get("lat") is not None:
                    p["field_note"] = {"lat": item["lat"], "lng": item["lng"], "heading": item.get("heading"), "acc": item.get("acc")}
                done += 1
                print(f"Фото к месту «{p['title']}» от {author}")
        elif item.get("kind") == "point":
            pid = "user-" + re.sub(r"[^a-z0-9]+", "", str(item.get("id", "")).lower())[:10]
            if pid in by_id:
                continue
            point = {
                "id": pid, "draft": True, "title": item.get("title", "Без названия"), "title_zh": "", "old_name": "",
                "lat": item.get("lat"), "lng": item.get("lng"), "heading": item.get("heading"),
                "stand": "", "text": item.get("note", ""),
            }
            old_path = ROOT / "img" / city / f"{pid}-old.jpg"
            now_path = ROOT / "img" / city / f"{pid}-now.jpg"
            if save_image(item.get("imgOld"), old_path):
                point["old"] = {"src": f"img/{city}/{pid}-old.jpg", "thumb": f"img/{city}/{pid}-old.jpg", "year": "", "w": 4, "h": 3,
                                "credit": author, "license": "уточнить", "source": ""}
            if save_image(item.get("img"), now_path):
                point["now"] = {"src": f"img/{city}/{pid}-now.jpg", "year": year, "credit": author,
                                "license": "фото участника проекта", "source": "", "aligned": False}
            if "old" not in point and "now" in point:
                # приложению нужен хотя бы один снимок в поле old
                point["old"] = dict(point.pop("now"), thumb=f"img/{city}/{pid}-now.jpg", w=4, h=3)
                point["now"] = None
            if "old" in point:
                point.setdefault("now", None)
                data["points"].append(point)
                by_id[pid] = point
                done += 1
                print(f"Новое место «{point['title']}» от {author} (черновик, нужно дописать)")

    data_path.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"Готово, добавлено записей: {done}")


if __name__ == "__main__":
    main()
