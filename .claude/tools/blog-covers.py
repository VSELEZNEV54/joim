#!/usr/bin/env python3
"""Обложки статей: одно имя на статью, store/assets/img/blog/<адрес>.jpg (до 1920 по ширине, 16:9) и <адрес>-s.jpg (800, для карточек).
   python3 .claude/tools/blog-covers.py            собрать все из SRC
   python3 .claude/tools/blog-covers.py leto=путь  поставить новый кадр одной статье (потом поменять строку в SRC)
Разметка статей и карточек не меняется: заменили файл, запустили scripts/webp.mjs и сборку."""
import os, sys
sys.path.insert(0, os.path.expanduser('~/Library/Python/3.9/lib/python/site-packages'))
from PIL import Image

IMG = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../store/assets/img')
# адрес статьи: (исходник, центр кадра по вертикали 0..1); None: своя обложка из Higgsfield, без аргумента не трогаем
SRC = {
    'akkumulyator': ('deck/photo-hood.jpg', .5),
    'akkumulyator-posle-prostoya': ('hero/es99-hero.jpg', .4),
    'zavesti-mashinu-odnomu': ('hero/es55-hero.jpg', .4),
    'zapusk-v-moroz': ('hero/es29-hero.jpg', .4),
    'vybor': ('deck/es29-stage.jpg', .6),
    'puskovoe-ili-zaryadnoe': ('deck/es19-stage.jpg', .6),
    'kak-zaryadit-puskovoe-ustroystvo': ('deck/es19-kit.png', .5),
    'kak-podkachat-koleso': ('deck/es99-stage.jpg', .6),
    'chto-vzyat-v-dalnyuyu-poezdku': None,
    'chto-kupit-v-pervuyu-mashinu': ('deck/es29-kit.png', .5),
    'poezdki-s-sobakoy': None,
    'sovety-na-leto': None,
    'poezdki-v-dozhd': None,
    'obsluzhivanie-avtomobilya': None,
    'kak-vybrat-avtopylesos': ('deck/pvc8-stage.jpg', .5),
    'salon': ('hero/pvc8-hero.jpg', .5),
    'kak-ubrat-sherst-iz-salona': ('hero/pvc7-hero.jpg', .5),
    'kak-ubrat-pesok-iz-salona': ('hero/pvc1-hero.jpg', .5),
    'uborka-shcheley-salona': ('deck/pvc7-stage.jpg', .5),
    'zima': None,
}

def make(slug, src, cy):
    im = Image.open(src).convert('RGB')
    w, h = im.size
    if w / h > 16 / 9:
        cw, ch = round(h * 16 / 9), h
    else:
        cw, ch = w, round(w * 9 / 16)
    x, y = (w - cw) // 2, min(max(round(h * cy - ch / 2), 0), h - ch)
    im = im.crop((x, y, x + cw, y + ch))
    for suf, tw, q in (('', 1920, 84), ('-s', 800, 80)):
        t = min(tw, cw)
        im.resize((t, round(t * 9 / 16)), Image.LANCZOS).save(f'{IMG}/blog/{slug}{suf}.jpg', quality=q, optimize=True, progressive=True)

os.makedirs(f'{IMG}/blog', exist_ok=True)
one = dict(a.split('=', 1) for a in sys.argv[1:])
done = 0
for slug, v in SRC.items():
    if slug in one: make(slug, one[slug], .5)
    elif not one and v: make(slug, f'{IMG}/{v[0]}', v[1])
    else: continue
    done += 1
print('Обложек:', done)
