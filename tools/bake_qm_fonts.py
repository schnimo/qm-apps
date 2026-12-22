#!/usr/bin/env python3
"""Bake Schnimo's M-cluster type into glyph atlases: apps/qm_motorsport/qm_font_m.js (read by qm_fontswap.js).

The head unit has no font rasteriser for apps, so the glyphs are drawn here, at build time, in the kit's atlas format
(kit/tools/bake_fonts.py): {size, ascent, descent, atlasW, atlasH, alpha: base64(zlib(8-bit)), glyphs:
{code: [x, y, w, h, ox, oy, adv]}}, ox/oy the bitmap's offset from the pen at the baseline.

The look of a BMW M iDrive 8 cluster:
  Michroma (upright)        hero numbers and readouts: the kit's 'num', 'light' and 'gear' families. Digits all
                            take the widest digit's advance (tabular), so live numbers never jitter.
  Michroma (slanted 12 deg) 'mslant': drive and drivetrain modes (in capitals), gauge scale numbers, trip values.
  Inter Regular / Medium    'label' / 'bold': units, small badges, titles and the secondary labels.
Michroma is very wide: it is drawn at MICHROMA_K of the asked size, so values keep to the boxes laid out for it.

Both fonts: SIL Open Font License 1.1 (licence texts in the output, module.exports.license).
  Michroma: https://github.com/google/fonts/tree/main/ofl/michroma
  Inter:    https://github.com/rsms/inter (Debian fonts-inter)

  MICHROMA=/path/Michroma-Regular.ttf INTER_DIR=/usr/share/fonts/opentype/inter python3 tools/bake_qm_fonts.py
"""
import base64, json, math, os, zlib
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '..', 'apps', 'qm_motorsport', 'qm_font_m.js')
MICHROMA = os.environ.get('MICHROMA', '/tmp/gf/fonts/ofl/michroma/Michroma-Regular.ttf')
MICHROMA_OFL = os.path.join(os.path.dirname(MICHROMA), 'OFL.txt')
INTER_DIR = os.environ.get('INTER_DIR', '/usr/share/fonts/opentype/inter')

TEXT = ''.join(chr(c) for c in range(32, 127)) + '°μµ·–—…×±²³€'
DIGITS = '0123456789.,:-+%°/ ' + 'ABCDEFGHIJKLMNOPQRSTUVWXYZ' + 'kmhrpbasixgµ'      # numbers and indicator words (AUTO, OPEN ...)
GEAR = '0123456789NRPDSMABCF-'
MICHROMA_K = 0.74          # Michroma at this much of the asked size (its digits ~1.1x the old face's)
SLANT = math.tan(math.radians(12))

FAMILIES = {
    # family: (font file, scale, slant, tabular digits, [(size, charset)])
    'label':  (os.path.join(INTER_DIR, 'Inter-Regular.otf'), 1.0, False, False, [(18, TEXT), (24, TEXT), (32, TEXT), (44, TEXT)]),
    'bold':   (os.path.join(INTER_DIR, 'Inter-Medium.otf'), 1.0, False, False, [(24, TEXT), (32, TEXT), (44, TEXT), (64, TEXT)]),
    'num':    (MICHROMA, MICHROMA_K, False, True, [(40, TEXT), (64, DIGITS), (96, DIGITS), (150, DIGITS)]),
    'light':  (MICHROMA, MICHROMA_K, False, True, [(32, TEXT), (64, TEXT), (110, DIGITS)]),
    'gear':   (MICHROMA, MICHROMA_K, False, True, [(200, GEAR), (300, GEAR)]),
    'mslant': (MICHROMA, MICHROMA_K, True, True, [(18, TEXT), (24, TEXT), (32, TEXT), (44, TEXT)]),
}
SOURCES = {'label': 'Inter-Regular', 'bold': 'Inter-Medium', 'num': 'Michroma-Regular', 'light': 'Michroma-Regular',
           'gear': 'Michroma-Regular', 'mslant': 'Michroma-Regular, slanted 12 degrees'}


# Michroma's own degree sign and percent read as 'o' and 'o/o' at a glance: in the Michroma families these come from
# Inter Medium, sized to Michroma's digit height
SUBST = '°%'
SUBST_FONT = os.path.join(INTER_DIR, 'Inter-Medium.otf')
SUBST_K = 0.78           # Inter at this much of the asked size: its cap height ~ Michroma's at MICHROMA_K


def bake(path, scale, slant, tabular, size, charset):
    font = ImageFont.truetype(path, max(1, round(size * scale)))
    sub = ImageFont.truetype(SUBST_FONT, max(1, round(size * SUBST_K))) if path == MICHROMA else None
    ascent, descent = font.getmetrics()
    digit_adv = max(font.getlength(c) for c in '0123456789') if tabular else 0
    imgs = []
    for ch in dict.fromkeys(charset):
        f = sub if (sub is not None and ch in SUBST) else font
        if f.getmask(ch).getbbox() is None and ch != ' ':
            if ch.strip():
                continue        # not in the font: left out (qm_fontswap.js draws such a string in the kit's font)
        adv = f.getlength(ch)
        shift = 0.0
        if tabular and ch in '0123456789':
            shift = (digit_adv - adv) / 2      # centred in the common width
            adv = digit_adv
        pad = int(size * scale * 1.2) + 8
        W = H = pad * 3
        im = Image.new('L', (W, H), 0)
        ImageDraw.Draw(im).text((pad, pad * 2), ch, font=f, fill=255, anchor='ls')
        if slant:
            # forward slant about the baseline (row pad*2): the top leans right
            im = im.transform((W, H), Image.AFFINE, (1, SLANT, -SLANT * pad * 2, 0, 1, 0), resample=Image.BICUBIC)
        bb = im.getbbox()
        if bb is None:
            imgs.append((ch, None, (0, 0), adv))
            continue
        crop = im.crop(bb)
        imgs.append((ch, crop, (bb[0] - pad + shift, bb[1] - pad * 2), adv))
    AW = 1024
    x = y = rowh = 0
    place = {}
    for ch, im, off, adv in imgs:
        if im is None:
            place[ch] = (0, 0, 0, 0)
            continue
        if x + im.width > AW:
            x, y, rowh = 0, y + rowh + 1, 0
        place[ch] = (x, y, im.width, im.height)
        x += im.width + 1
        rowh = max(rowh, im.height)
    AH = y + rowh + 1
    atlas = Image.new('L', (AW, AH), 0)
    glyphs = {}
    for ch, im, off, adv in imgs:
        px, py, pw, ph = place[ch]
        if im is not None:
            atlas.paste(im, (px, py))
        glyphs[ord(ch)] = [px, py, pw, ph, round(off[0], 2), off[1], round(adv, 2)]
    return {'size': size, 'ascent': ascent, 'descent': descent, 'atlasW': AW, 'atlasH': AH,
            'alpha': base64.b64encode(zlib.compress(atlas.tobytes(), 9)).decode(), 'glyphs': glyphs}


def main():
    out = {}
    for fam, (path, scale, slant, tabular, sizes) in FAMILIES.items():
        out[fam] = {'family': 'qmm_' + fam, 'source': SOURCES[fam], 'cacheKey': 'qmm1',
                    'sizes': [bake(path, scale, slant, tabular, s, cs) for s, cs in sizes]}
        print(fam, [s for s, _ in sizes])
    inter_ofl = ''
    for cand in ('/usr/share/doc/fonts-inter/copyright', os.path.join(INTER_DIR, 'LICENSE.txt')):
        if os.path.exists(cand):
            inter_ofl = open(cand, encoding='utf-8').read()
            break
    lic = ('Michroma\n' + open(MICHROMA_OFL, encoding='utf-8').read() + '\n\nInter\n' + inter_ofl)
    head = ("'use strict';\n"
            "/* Schnimo's M-cluster type, baked into glyph atlases by tools/bake_qm_fonts.py: Michroma (upright, and slanted\n"
            " * 12 degrees as 'mslant') for the numbers and modes, Inter (Regular, Medium) for labels and units.\n"
            " * Both SIL Open Font License 1.1: Copyright 2011 The Michroma Project Authors (https://github.com/googlefonts/\n"
            " * Michroma-font); Copyright 2016 The Inter Project Authors (https://github.com/rsms/inter).\n"
            " * Licence texts: module.exports.license */\n")
    body = 'module.exports = ' + json.dumps(out, separators=(',', ':')) + ';\nmodule.exports.license = ' + json.dumps(lic) + ';\n'
    open(OUT, 'w', encoding='utf-8', newline='\n').write(head + body)
    print(OUT, os.path.getsize(OUT) // 1024, 'KiB')


if __name__ == '__main__':
    main()
