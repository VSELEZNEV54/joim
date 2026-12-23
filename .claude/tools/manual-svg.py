"""Чертежи корпуса для электронных инструкций (/instructions/<модель>/) из векторных инструкций бренда.

  python3 -I .claude/tools/manual-svg.py ПАПКА_PDF ПАПКА_SVG     # в ПАПКА_PDF лежат папки es2, es19 … pvc8 с PDF инструкции

Берем только контуры внутри прямоугольника вида. Подписи и зеленые выноски листа на видах корпуса не попадают: на сайте точки и названия свои.
Все виды приводятся к одному стилю: белые линии, темная заливка. Инструкции пылесосов напечатаны на белом, у них цвета меняются местами.
"""
import glob, os, sys
sys.path.append(os.path.expanduser('~/Library/Python/3.9/lib/python/site-packages'))
import fitz

# вид: (модель, страница, прямоугольник в долях ширины страницы, лист темный)
VIEWS = {
    'es19-front': ('es19', 1, (.1050, .2610, .3000, .6320), True), 'es19-ports': ('es19', 1, (.0990, .1100, .2960, .1960), True),
    'es29-front': ('es29', 1, (.1050, .2610, .3000, .6320), True), 'es29-ports': ('es29', 1, (.0990, .1100, .2960, .1960), True),
    'es2-front': ('es2', 1, (.0900, .2530, .2930, .6320), True), 'es2-ports': ('es2', 1, (.0900, .1100, .2910, .1960), True),
    'es55-front': ('es55', 0, (.3100, .0790, .4670, .3700), True), 'es99-front': ('es99', 0, (.3100, .0790, .4670, .3700), True),
    'pvc1-front': ('pvc1', 2, (.5690, .0790, .6340, .6500), False),
    'pvc7-front': ('pvc7', 2, (.5310, .1720, .7030, .2920), False), 'pvc7-display': ('pvc7', 2, (.7820, .1700, .8540, .2630), True),
    'pvc8-front': ('pvc8', 2, (.6190, .1640, .7860, .5570), False),
}
# рисунки шагов и насадок пылесосов: координаты сняты с листа шириной 1800 px. Зеленые стрелки остаются (в цвете сайта), вода становится серой
STEPS = {
    'pvc1': (1, {'c1': (948,149,1066,319), 'c2': (1165,152,1300,250), 'c3': (1370,136,1512,308), 'c4': (1596,158,1690,310), 'c5': (975,388,1068,540), 'c6': (1168,384,1292,530), 'c7': (1368,390,1495,530), 'c8': (1582,376,1712,528)}),
    'pvc1+': (3, {'a1': (1032,790,1122,1035), 'a2': (1290,790,1380,1035), 'a3': (1515,785,1645,1045), 'low': (1040,238,1112,350), 'full': (1300,238,1372,350), 'charge': (1552,238,1626,350)}),
    'pvc1++': (2, {'n1': (118,60,212,305), 'n2': (372,66,465,305), 'n3': (640,64,735,305), 'n4': (384,478,495,614), 'power': (64,812,170,955), 'speed': (398,812,640,955), 'bin!': (770,1064,842,1148)}),
    'pvc7': (2, {'c1': (160,188,488,380), 'c2': (182,476,416,664), 'c3': (198,748,420,822), 'c4': (172,872,486,1022), 'c5': (540,184,876,308), 'c6': (520,404,862,556), 'c7': (545,628,838,772), 'c8': (548,838,836,1040),
                 'a1': (978,578,1070,632), 'a2': (1226,600,1376,632), 'a3': (1474,594,1538,632), 'a4': (976,765,1028,800), 'a5': (1224,762,1332,800), 'a6': (1474,762,1558,800), 'a7': (976,915,1030,956)}),
    'pvc7+': (3, {'m1!': (144,608,198,678), 'm2!': (144,765,198,835), 'm3!': (144,922,198,992), 'charge': (1038,345,1618,682)}),
    'pvc8': (1, {'c1': (1015,255,1092,416), 'c2': (1242,255,1330,420), 'c3': (1462,246,1580,418), 'c4': (996,520,1146,646), 'c5': (1224,518,1336,646), 'c6': (1470,525,1582,646)}),
    'pvc8+': (2, {'a1': (138,240,430,324), 'a2': (508,240,815,324), 'a3': (132,420,505,502), 'power': (155,893,240,1016)}),
    'pvc8++': (3, {'a4': (990,910,1550,1000), 'charge': (950,325,1178,497)}),
}
# подписи листа внутри прямоугольника вида: не берем (те же доли 1800 px)
SKIP = {'pvc7-front': [(970,418,1168,452), (1250,418,1310,452)], 'pvc7-charge': [(1385,570,1550,648)]}
HOLES = {'pvc7-display', 'pvc7-m1', 'pvc7-m2', 'pvc7-m3'}  # знаки прорезаны в плашке: под нее кладем белую подложку
THICK = {'pvc1-front': 9, 'pvc7-front': 3.2, 'pvc8-front': 4, 'es55-front': 3.2, 'es99-front': 3.2}  # вид на странице мелкий, тонкая линия пропала бы
LINE, BODY, GREEN, WATER = '#fff', '#161616', '#A6FF00', '#6F7A75'


def lum(c): return .3 * c[0] + .59 * c[1] + .11 * c[2]
def green(c): return c[1] > c[0] + .12 and c[1] > c[2] + .12


def blue(c): return c[2] > c[0] + .1 and c[2] > c[1] - .02


def build(pdf_dir, out):
    os.makedirs(out, exist_ok=True)
    pages = {}
    views = {k: v + (False,) for k, v in VIEWS.items()}
    for key, (no, items) in STEPS.items():
        for n, b in items.items(): views[f"{key.strip('+')}-{n.strip('!')}"] = (key.strip('+'), no, tuple(v / 1800 for v in b), n.endswith('!'), True)
    for name, (model, no, b, dark, step) in views.items():
        if (model, no) not in pages:
            p = fitz.open(glob.glob(os.path.join(pdf_dir, model, '*.pdf'))[0])[no]; pages[(model, no)] = (p, p.rect.width, p.get_drawings())
        page, w, drawings = pages[(model, no)]
        r = fitz.Rect(*[v * w for v in b]); k = 1000 / r.width
        X = lambda p: f'{(p.x - r.x0) * k:.1f} {(p.y - r.y0) * k:.1f}'
        body = []; skip = [fitz.Rect(*[v / 1800 * w for v in q]) for q in SKIP.get(name, [])]
        def tone(c):  # цвет листа в цвет сайта
            if step and green(c): return GREEN
            if step and blue(c): return WATER
            return (LINE if lum(c) > .45 else BODY) if dark else (LINE if lum(c) < .7 else BODY)
        for d in drawings:
            q = d['rect']
            if q.is_infinite or not step and not r.intersects(q) and not (r.contains(q.tl)): continue
            if step:  # корпус на рисунках шагов обрезан маской листа: длинный контур берем, лишнее срежет viewBox
                if q.width > r.width * 2.4 or q.height > r.height * 2.4 or min(q.x1, r.x1) < max(q.x0, r.x0) or min(q.y1, r.y1) < max(q.y0, r.y0): continue
                if d.get('fill') and not d.get('color') and lum(d['fill']) > .93 and q.width > r.width * 1.05: continue
            elif q.x0 < r.x0 - 1 or q.y0 < r.y0 - 1 or q.x1 > r.x1 + 1 or q.y1 > r.y1 + 1: continue  # фон, водяной знак, выноски наружу
            if any(k_.contains(q) for k_ in skip): continue
            fill, stroke = d.get('fill'), d.get('color')
            if not step and ((fill and green(fill)) or (stroke and green(stroke))): continue
            path, last = [], None
            for it in d['items']:
                if it[0] in 'lc':
                    if last is None or abs(it[1] - last) > .01: path.append('M' + X(it[1]))
                    path.append(('L' + X(it[2])) if it[0] == 'l' else 'C' + ' '.join(X(p) for p in it[2:5])); last = it[-1]
                elif it[0] == 're':
                    a = it[1]; path.append(f'M{X(a.tl)}L{X(a.tr)}L{X(a.br)}L{X(a.bl)}Z'); last = None
                elif it[0] == 'qu':
                    a = it[1]; path.append(f'M{X(a.ul)}L{X(a.ur)}L{X(a.lr)}L{X(a.ll)}Z'); last = None
            if not path: continue
            if d.get('closePath'): path.append('Z')
            at = f' fill="{tone(fill)}"' if fill else ' fill="none"'
            if fill and d.get('even_odd'): at += ' fill-rule="evenodd"'
            if fill and name in HOLES: body.append((f' fill="{LINE}"', f'M{X(q.tl)}L{X(q.tr)}L{X(q.br)}L{X(q.bl)}Z'.replace(X(q.tl), f'{(q.x0 - r.x0) * k + 60:.0f} {(q.y0 - r.y0) * k + 60:.0f}').replace(X(q.tr), f'{(q.x1 - r.x0) * k - 60:.0f} {(q.y0 - r.y0) * k + 60:.0f}').replace(X(q.br), f'{(q.x1 - r.x0) * k - 60:.0f} {(q.y1 - r.y0) * k - 60:.0f}').replace(X(q.bl), f'{(q.x0 - r.x0) * k + 60:.0f} {(q.y1 - r.y0) * k - 60:.0f}')))
            if stroke: at += f' stroke="{tone(stroke)}" stroke-width="{max((d.get("width") or .5) * k, THICK.get(name, 2.2)):.1f}"'
            body.append((at, ''.join(path)))
        merged = []  # соседние контуры без заливки с одним стилем пишем одним path
        for at, p in body:
            if merged and merged[-1][0] == at and 'fill="none"' in at: merged[-1][1] += p
            else: merged.append([at, p])
        svg = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 {r.height * k:.0f}" width="1000" height="{r.height * k:.0f}" stroke-linejoin="round" stroke-linecap="round">'
               + ''.join(f'<path{a} d="{p}"/>' for a, p in merged) + '</svg>')
        open(os.path.join(out, name + '.svg'), 'w', encoding='utf-8').write(svg)
        print(name, f'1000 x {r.height * k:.0f}', len(merged), 'контуров', len(svg) // 1024, 'КБ')


if __name__ == '__main__': build(sys.argv[1], sys.argv[2])
