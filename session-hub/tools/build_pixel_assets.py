#!/usr/bin/env python3
# 把 LimeZu Modern Interiors（本人付費素材，授權：可改可用、不可散布素材本身、需標註作者）
# 裁成像素辦公室要用的小圖，寫進 hooks/pixel-assets.ts（只在本機 mod 用，不可放進公開 repo）
# 桌面版的 Svg 不准夾帶圖片（<image> 會整張被拒），所以全部轉成純向量：每排同色像素＝一條 1px 線
import json, os, sys
from PIL import Image

# 素材位置用環境變數 LIMEZU_DIR 指定（指到 Modern_Interiors_RPG_Maker_Version/RPG_MAKER_MV）
SRC = os.environ.get('LIMEZU_DIR') or sys.exit('請先設定 LIMEZU_DIR，指到你自己買的 LimeZu Modern Interiors 的 RPG_MAKER_MV 資料夾')
GEN = SRC + '/Characters/MV_Character_Generator'
TH = SRC + '/Interiors/Theme_Sorter_MV'
OUT = os.path.join(os.path.dirname(__file__), '..', 'hooks', 'pixel-assets.ts')

# 角色零件：每張 144×384＝3 格 × 4 方向（下、左、右、上），一格 48×96
# 取：正面站立、背面 3 格（打字動畫用 0、2，睡覺用 1）
FRAMES = {'front': (1, 0)}
TOP = 8  # 每格上面 8px 是空的（帽子會用到一點）

LAYERS = {
    'body1': GEN + '/MV_Bodies/!MV_Body_1.png',
    'body2': GEN + '/MV_Bodies/$MV_Body_2.png',
    'body3': GEN + '/MV_Bodies/!$MV_Body_3.png',
    'body4': GEN + '/MV_Bodies/MV_Body_4.png',
    'eyes': GEN + '/MV_Eyes/MV_Eyes_1.png',
}
OUTFITS = [28, 13, 9, 21, 47, 22, 16, 1, 15, 24, 25, 2]
HAIRS = [2, 4, 9, 11, 12, 16, 18, 23, 25, 26, 37, 40, 51, 53, 58, 61]
ACCS = {'beret': 2, 'bopper': 8, 'glasses': 11, 'mug': 13}
for n in OUTFITS:
    LAYERS[f'outfit{n}'] = GEN + f'/MV_Outfits/MV_Outfit_{n}.png'
for n in HAIRS:
    LAYERS[f'hair{n}'] = GEN + f'/MV_Hairstyles/MV_Hairstyles_{n}.png'
for k, n in ACCS.items():
    LAYERS[k] = GEN + f'/MV_Accessories/MV_Accessories_{n}.png'

# 家具：大範圍框住，再自動修掉透明邊
FURN = {
    'desk': (TH + '/Kitchen_01.png', (486, 396, 574, 444)),
    'clip': (TH + '/Hospital_01.png', (290, 450, 338, 494)),
    'coffee': (TH + '/Kitchen_01.png', (54, 476, 96, 530)),
    'counter2': (TH + '/Kitchen_01.png', (96, 570, 260, 612)),
    'ctable': (TH + '/Kitchen_01.png', (384, 192, 432, 240)),
    'sofa': (TH + '/Living_Room_02.png', (144, 192, 288, 288)),
    'palm': (TH + '/Living_Room_01.png', (576, 130, 672, 240)),
    'tree': (TH + '/Living_Room_01.png', (620, 236, 672, 336)),
    'lamp': (TH + '/Living_Room_01.png', (384, 300, 432, 420)),
    'plant': (TH + '/Living_Room_01.png', (0, 240, 48, 288)),
}


def quant(im, ncol=24):
    """回傳 (調色盤 hex 清單, 每格顏色編號或 None 的取色函式)；半透明以下當透明"""
    im = im.convert('RGBA')
    al = im.split()[3].load()
    q = im.convert('RGB').quantize(colors=ncol, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
    pal = q.getpalette()
    px = q.load()
    hexes = ['#%02x%02x%02x' % tuple(pal[i * 3:i * 3 + 3]) for i in range(len(pal) // 3)]
    return hexes, (lambda x, y: None if al[x, y] < 128 else px[x, y])


def layer_runs(im):
    """角色零件：給 JS 疊圖用，存成 {p: 調色盤, r: [y, x, 長度, 顏色編號, ...]}"""
    hexes, at = quant(im)
    used, runs = {}, []
    for y in range(im.height):
        x = 0
        while x < im.width:
            c = at(x, y)
            if c is None:
                x += 1
                continue
            s = x
            while x < im.width and at(x, y) == c:
                x += 1
            ci = used.setdefault(c, len(used))
            runs += [y, s, x - s, ci]
    pal = [hexes[c] for c, _ in sorted(used.items(), key=lambda kv: kv[1])]
    return {'p': pal, 'r': runs}


def vector(im):
    """家具：直接產生 SVG 線條（同色一條 path，1px 粗、相對座標）"""
    hexes, at = quant(im)
    by = {}
    for y in range(im.height):
        x = 0
        while x < im.width:
            c = at(x, y)
            if c is None:
                x += 1
                continue
            s = x
            while x < im.width and at(x, y) == c:
                x += 1
            by.setdefault(c, []).append((s, y, x - s))
    out = []
    for c, rs in by.items():
        d, cx, cy = [], None, None
        for (x, y, n) in rs:
            d.append(f'M{x} {y}.5h{n}' if cx is None else f'm{x - cx} {y - cy}h{n}')
            cx, cy = x + n, y
        out.append(f'<path stroke="{hexes[c]}" d="{"".join(d)}"/>')
    return ''.join(out)


def laptop():
    O, F, H, L, B = (59, 51, 70, 255), (200, 204, 216, 255), (230, 233, 240, 255), (154, 160, 180, 255), (128, 133, 152, 255)
    im = Image.new('RGBA', (30, 20), (0, 0, 0, 0))
    px = im.load()
    for x in range(2, 28):
        for y in range(0, 15):
            edge = x in (2, 27) or y == 0
            px[x, y] = O if edge else (H if y == 1 else F)
    for x in range(12, 18):
        for y in range(6, 10):
            px[x, y] = L
    for x in range(0, 30):
        for y in range(15, 20):
            px[x, y] = O if (y in (15, 19) or x in (0, 29)) else B
    return im


def main():
    layers = {}
    for key, path in LAYERS.items():
        sheet = Image.open(path).convert('RGBA')
        layers[key] = {}
        for name, (c, r) in FRAMES.items():
            cell = sheet.crop((c * 48, r * 96 + TOP, c * 48 + 48, r * 96 + 96))
            if cell.getbbox() is None:
                continue
            layers[key][name] = layer_runs(cell)
    furn = {}
    for key, (path, box) in FURN.items():
        im = Image.open(path).convert('RGBA').crop(box)
        bb = im.getbbox()
        im = im.crop(bb)
        furn[key] = {'w': im.width, 'h': im.height, 'svg': vector(im)}
    lap = laptop()
    furn['laptop'] = {'w': lap.width, 'h': lap.height, 'svg': vector(lap)}
    total = sum(len(f['svg']) for f in furn.values())
    with open(OUT, 'w') as f:
        f.write('// 自動產生（tools/build_pixel_assets.py），不要手改。\n')
        f.write('// 素材：LimeZu「Modern Interiors」（limezu.itch.io），本人付費授權，僅本機自用，不可散布。\n')
        f.write(f'export const CELL = {{ w: 48, h: {96 - TOP} }}\n')
        f.write(f'export const OUTFITS = {json.dumps(OUTFITS)}\n')
        f.write(f'export const HAIRS = {json.dumps(HAIRS)}\n')
        f.write('export type Runs = { p: string[]; r: number[] }\n')
        f.write('export const LAYERS: Record<string, { front?: Runs }> = ')
        f.write(json.dumps(layers, separators=(',', ':')) + '\n')
        f.write('export const FURN: Record<string, { w: number; h: number; svg: string }> = ')
        f.write(json.dumps(furn, separators=(',', ':')) + '\n')
    print('寫入', os.path.abspath(OUT), '家具向量字元數', total)
    for k, v in furn.items():
        print(k, v['w'], v['h'], len(v['svg']))


main()
