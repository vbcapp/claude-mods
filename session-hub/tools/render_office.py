#!/usr/bin/env python3
"""將 GPT 辦公室與角色圖集在記憶體合成，供 Claude 原生 Image 顯示。

stdin: {chars:[{id,name,pose,ago,progress,say,tip,avatar}],seats:[],page:0}
stdout: {png,avatars,pages,page,visible,total}，所有圖片皆為完整 PNG 的 base64。
不改寫素材或任何使用者資料；stdout 只回一個 JSON。
"""
from __future__ import annotations

import base64
import hashlib
import io
import json
from pathlib import Path
import sys

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / "assets"
DESKS = [(x, y) for y in (365, 755) for x in (230, 558, 890)]
THEMES = {t["id"]: "office-" + t["id"] + ".png" for t in json.loads((ASSETS / "office-themes.json").read_text())}
REST = [(1185, 945), (1440, 945), (1170, 490), (1440, 490), (1150, 700), (1450, 700)]
INFO = {
    "work": ("工作中", "#3d9767"),
    "wait": ("等你回覆", "#cc644f"),
    "review": ("待你驗收", "#527da6"),
    "fresh": ("剛做完", "#b58a3b"),
    "rest": ("休息中", "#708b74"),
    "sleep": ("睡著了", "#85819b"),
}
FONT_PATHS = [
    "/System/Library/Fonts/PingFang.ttc",
    "/System/Library/Fonts/STHeiti Medium.ttc",
    "/System/Library/Fonts/Supplemental/Arial Unicode.ttf",
]


def font(size: int):
    for path in FONT_PATHS:
        if Path(path).is_file():
            return ImageFont.truetype(path, size)
    return ImageFont.load_default(size=size)


def encoded(im: Image.Image) -> str:
    buf = io.BytesIO()
    im.save(buf, format="PNG", optimize=True)
    return base64.b64encode(buf.getvalue()).decode("ascii")


def plan(chars: list[dict], seats: list[str]):
    """每頁最多六工位、六休息點，先放非休息角色；不丟棄任何身份。"""
    active = [c for c in chars if c["pose"] != "rest"]
    idle = [c for c in chars if c["pose"] == "rest"]
    pages = []
    while active or idle:
        group = active[:6]
        del active[:len(group)]
        occupied = {}
        deferred = []
        for c in group:
            preferred = seats.index(c["id"]) if c["id"] in seats[:6] else -1
            if preferred >= 0 and preferred not in occupied:
                occupied[preferred] = c
            else:
                deferred.append(c)
        for c in deferred:
            occupied[next(i for i in range(6) if i not in occupied)] = c
        floor = idle[:6]
        del idle[:len(floor)]
        for i in range(6):
            if not idle:
                break
            if i not in occupied:
                occupied[i] = idle.pop(0)
        pages.append({"desks": occupied, "floor": floor})
    return pages or [{"desks": {}, "floor": []}]


def normalize(payload):
    seen = set()
    chars = []
    for raw in payload.get("chars", [])[:100]:
        if not isinstance(raw, dict) or not isinstance(raw.get("id"), str) or raw["id"] in seen:
            continue
        seen.add(raw["id"])
        c = dict(raw)
        c["name"] = str(c.get("name") or "未命名窗口")[:200]
        c["pose"] = c.get("pose") if c.get("pose") in INFO else "rest"
        for k in ("ago", "say", "tip"):
            c[k] = str(c.get(k) or "")[:1000]
        try:
            c["avatar"] = int(c.get("avatar")) % 20
        except (ValueError, TypeError):
            c["avatar"] = int(hashlib.sha256(c["id"].encode()).hexdigest()[:8], 16) % 20
        chars.append(c)
    return chars


def fit(draw, text, face, width):
    text = " ".join(text.split())
    if draw.textlength(text, font=face) <= width:
        return text
    while text and draw.textlength(text + "…", font=face) > width:
        text = text[:-1]
    return text + "…"


def sprite(atlas, number):
    col, row = number % 4, number // 4
    # 邊界按原圖分數取整，不把相鄰人物混進同一格。
    return atlas.crop((round(col * atlas.width / 4), round(row * atlas.height / 5),
                       round((col + 1) * atlas.width / 4), round((row + 1) * atlas.height / 5)))


def plate(scene, c, cx, y, floor=False):
    draw = ImageDraw.Draw(scene)
    w, h = (136, 44) if floor else (280, 106)
    x = min(1536 - w - 8, max(8, round(cx - w / 2)))
    center = x + w / 2
    label, color = INFO[c["pose"]]
    draw.rounded_rectangle((x, y, x + w, y + h), radius=10,
                           fill="#fffcf5", outline="#c6b49d", width=2)

    title_face = font(16 if floor else 22)
    status_face = font(12 if floor else 18)
    detail_face = font(17)
    title = " ".join(c["name"].split())
    title_width = w - (16 if floor else 24)
    title_lines = [fit(draw, title, title_face, title_width)]
    if not floor and draw.textlength(title, font=title_face) > title_width:
        first = title
        while draw.textlength(first, font=title_face) > title_width:
            first = first[:-1]
        title_lines = [first, fit(draw, title[len(first):], title_face, title_width)]

    detail = "" if floor else c["say"]
    progress = c.get("progress")
    if not floor and not detail and isinstance(progress, dict):
        detail = f'{progress.get("done", 0)}/{progress.get("total", 0)} 項完成'
    detail = fit(draw, detail, detail_face, w - 24)

    # 依實際行數垂直置中，短標題不保留空白行。
    heights = [19, 15] if floor else [23] * len(title_lines) + [18] + ([18] if detail else [])
    gap = 2 if floor else 3
    top = y + (h - sum(heights) - gap * (len(heights) - 1)) / 2
    for line, height in zip(title_lines, heights):
        draw.text((center, top + height / 2), line, font=title_face,
                  fill="#292522", anchor="mm")
        top += height + gap

    status = label + (" · " + c["ago"] if c["ago"] else "")
    diameter = 8 if floor else 12
    spacing = 5 if floor else 7
    status = fit(draw, status, status_face, w - 16 - diameter - spacing)
    group_width = diameter + spacing + draw.textlength(status, font=status_face)
    left = center - group_width / 2
    status_height = heights[len(title_lines)]
    middle = top + status_height / 2
    draw.ellipse((left, middle - diameter / 2, left + diameter, middle + diameter / 2),
                 fill=color, outline="#51483d", width=1)
    draw.text((left + diameter + spacing, middle), status, font=status_face,
              fill="#51483d", anchor="lm")

    if detail:
        draw.text((center, top + status_height + gap + heights[-1] / 2), detail,
                  font=detail_face, fill="#6b6055", anchor="mm")


def bubble(scene, c, cx, y):
    pose = c["pose"]
    if pose not in ("work", "wait", "review", "fresh", "sleep"):
        return
    label, color = INFO[pose]
    text = "Zzz" if pose == "sleep" else label
    draw = ImageDraw.Draw(scene)
    # 狀態字放大兩倍，泡泡仍留在人物右側，不擋臉或越過工作區隔間。
    face = font(36)
    if pose == "work":
        text = "工作中"
    text = fit(draw, text, face, 260)
    width = max(80, round(draw.textlength(text, font=face)) + 20)
    x = round(cx - width / 2)
    draw.rounded_rectangle((x, y, x + width, y + 54), radius=10, fill="#fffaf2", outline=color, width=2)
    draw.text((x + 10, y + 5), text, font=face, fill=color)


def render(payload):
    chars = normalize(payload)
    seats = payload.get("seats", [])
    if not isinstance(seats, list):
        seats = []
    pages = plan(chars, seats)
    try:
        page = max(0, min(len(pages) - 1, int(payload.get("page", 0))))
    except (ValueError, TypeError):
        page = 0
    layout = pages[page]
    background = Image.open(ASSETS / THEMES.get(payload.get("theme"), THEMES["nordic"])).convert("RGBA")
    atlas = Image.open(ASSETS / "characters.png").convert("RGBA")
    scene = background.copy()
    sprites = {i: sprite(atlas, i) for i in {c["avatar"] for c in chars}}
    for index, c in sorted(layout["desks"].items()):
        x, y = DESKS[index]
        fig = sprites[c["avatar"]].resize((156, 156), Image.Resampling.LANCZOS)
        scene.alpha_composite(fig, (x - 78, y - 105))
        patch = (x - 125, y, x + 125, y + 115)
        scene.paste(background.crop(patch), patch[:2])
        plate(scene, c, x, y + 118)
        bubble(scene, c, x, y - 160)
    for c, (x, feet_y) in zip(layout["floor"], REST):
        fig = sprites[c["avatar"]].resize((156, 156), Image.Resampling.LANCZOS)
        # 人物完整在所有家具前面，不再貼回沙發前景遮擋身體。
        scene.alpha_composite(fig, (x - 78, feet_y - 156))
        plate(scene, c, x, feet_y + 9, floor=True)
    avatars = {}
    for c in chars:
        tile = sprites[c["avatar"]]
        # 正方形頭像，保留髮型與表情；所有身份與全景同一來源。
        box = (round(tile.width * .14), round(tile.height * .04), round(tile.width * .86), round(tile.height * .76))
        # 頭肩近景128px，提供Retina小圖足夠像素，避免先縮48px再放大。
        avatar = tile.crop(box).resize((128, 128), Image.Resampling.LANCZOS)
        avatars[c["id"]] = encoded(avatar)
    # 先保留原生1536px，只有整棵Image樹超過2MiB才逐級降尺寸。
    # 頭像解析度固定保留；不要為了省容量優先犧牲臉部細節。
    image_bytes = 0
    for size in [(1536, 1024), (1344, 896), (1152, 768), (960, 640), (768, 512)]:
        rgb = scene.convert("RGB")
        if rgb.size != size:
            rgb = rgb.resize(size, Image.Resampling.LANCZOS)
        png = encoded(rgb)
        image_bytes = sum(len(base64.b64decode(one)) for one in [png, *avatars.values()])
        if image_bytes < 2 * 1024 * 1024:
            break
    if image_bytes >= 2 * 1024 * 1024:
        raise ValueError("辦公室與頭像超過2MiB圖片總額")
    return {"png": png, "avatars": avatars, "pages": len(pages), "page": page,
            "visible": len(layout["desks"]) + len(layout["floor"]), "total": len(chars),
            "theme": payload.get("theme", "nordic"), "officeSize": list(size), "avatarSize": 128, "imageBytes": image_bytes,
            "visibleIds": [c["id"] for _, c in sorted(layout["desks"].items())] + [c["id"] for c in layout["floor"]],
            "poses": {c["id"]: c["pose"] for c in chars}}



def main():
    payload = json.load(sys.stdin)
    if not isinstance(payload, dict):
        raise ValueError("輸入必須為 JSON 物件")
    print(json.dumps(render(payload), ensure_ascii=False, separators=(",", ":")))


if __name__ == "__main__":
    main()
