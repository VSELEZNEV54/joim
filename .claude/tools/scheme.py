"""Слайды галереи «Размеры» и «Что где находится» из векторных схем бренда.

  python3 -I .claude/tools/scheme.py views ПАПКА_PDF ПАПКА_ВИДОВ   # виды корпуса из PDF в SVG
  python3 -I .claude/tools/scheme.py slides ПАПКА_ВИДОВ OUT.json    # разметка слайдов
  playwright-cli --session ИМЯ run-code --filename=scheme-shot.js    # снимки PNG (в файле подставить __JSON__ и __OUT__)
  python3 -I .claude/tools/scheme.py webp ПАПКА_PNG                 # в store/assets/img/scheme/

Исходники: «ПЗУ лист 2026/All_.pdf» и Mockup-листы из Box/<модель>/CUT/Product. Красные размерные линии листа в кадр
не попадают: берем только прямоугольник вида, размеры подписываем шрифтом сайта. У пылесосов векторной схемы нет, там студийное фото.
Слайд 1000 × 1000, снимается в 2000 px. Кегль не меньше 32: в галерее телефона слайд шириной 343 px.
"""
import base64, glob, json, os, re, sys
sys.path.append(os.path.expanduser('~/Library/Python/3.9/lib/python/site-packages'))

# вид: (конец имени PDF, страница, прямоугольник в пунктах)
A, M19, M29, M55, M99 = 'All_.pdf', 'ES19_body_RAL_.pdf', 'ES-29_MockUp_Green.pdf', 'ES_55_Mockup_gray_.pdf', 'ES_99_Mockup_green_.pdf'
VIEWS = {
    'es2-front': (A, 1, None), 'es2-side': (A, 1, None), 'es2-lamp': (A, 1, None), 'es2-ports': (A, 1, None),
    'es19-front': (A, 2, (112, 615, 424, 1229)), 'es19-side': (A, 2, (503, 615, 639, 1229)), 'es19-lamp': (A, 2, (113, 1300, 422, 1422)), 'es19-ports': (M19, 0, (82, 102, 357, 210)),
    'es29-front': (A, 3, (79, 610, 392, 1225)), 'es29-side': (A, 3, (513, 610, 649, 1225)), 'es29-lamp': (A, 3, (80, 1308, 390, 1430)), 'es29-ports': (M29, 0, (122, 136, 404, 247)),
    'es55-front': (A, 4, (44, 602, 362, 1219)), 'es55-side': (A, 4, (414, 601, 619, 1220)), 'es55-lamp': (A, 4, (47, 1276, 364, 1481)), 'es55-top': (A, 4, (47, 364, 364, 568)), 'es55-usb': (M55, 0, (1006, 582, 1131, 744)), 'es55-boost': (M55, 0, (1553, 586, 1678, 749)),
    'es99-front': (A, 5, (47, 600, 369, 1224)), 'es99-side': (A, 5, (437, 600, 644, 1224)), 'es99-lamp': (A, 5, (46, 1274, 366, 1481)), 'es99-top': (A, 5, (47, 365, 367, 572)), 'es99-usb': (M99, 0, (1006, 582, 1131, 744)), 'es99-boost': (M99, 0, (1553, 586, 1678, 749)),
}
# у ES-2 контуры листа перекрываются: рамка поиска, точный край ищем по пикселям
ES2 = {'es2-front': (60, 560, 420, 1230), 'es2-side': (485, 560, 625, 1230), 'es2-lamp': (60, 340, 420, 500), 'es2-ports': (60, 1230, 420, 1420)}
RECOLOR = {'es19-ports': {'#84c550': '#92c01e', '#1e0f00': '#1d1d1b'}}


TAG = re.compile(r'<(?:path|use)\b[^>]*/>')


def no_red(svg):  # размерные линии и выноски листа красные: такие контуры убираем
    red = lambda t: any(int(c[:2], 16) > 0xb0 and int(c[2:4], 16) < 0x70 and int(c[4:], 16) < 0x70 for c in re.findall(r'(?:stroke|fill)="#([0-9a-f]{6})"', t))
    return TAG.sub(lambda m: '' if red(m[0]) else m[0], svg)


def views(pdf_dir, out):
    import fitz
    import numpy as np
    os.makedirs(out, exist_ok=True)

    def svg_of(src, no, clip):  # вид листа отдельным SVG, красные размерные линии и выноски убраны
        doc = fitz.open(); pg = doc.new_page(width=clip.width, height=clip.height)
        pg.show_pdf_page(pg.rect, src, no, clip=clip)
        return no_red(pg.get_svg_image(text_as_path=True))

    for name, (tail, no, r) in VIEWS.items():
        src = fitz.open([p for p in glob.glob(os.path.join(pdf_dir, '*.pdf')) if p.endswith(tail)][0])
        box = fitz.Rect(r or ES2[name]) + (-6, -6, 6, 6); z = 4
        pm = src[no].get_pixmap(matrix=fitz.Matrix(z, z), clip=box)
        a = np.frombuffer(pm.samples, np.uint8).reshape(pm.height, pm.width, pm.n)[..., :3].astype(int)
        body = (a.max(2) < 150) | ((a[..., 1] > a[..., 0] + 15) & (a[..., 1] > a[..., 2] + 40))
        ys = np.where(body.sum(1) > 40)[0]; xs = np.where(body.sum(0) > 40)[0]
        clip = fitz.Rect(box.x0 + xs[0] / z, box.y0 + ys[0] / z, box.x0 + (xs[-1] + 1) / z, box.y0 + (ys[-1] + 1) / z)
        svg = svg_of(src, no, clip)
        for x, y in RECOLOR.get(name, {}).items(): svg = svg.replace(x, y)
        open(os.path.join(out, name + '.svg'), 'w', encoding='utf-8').write(svg)
        print(name, 'высота к ширине', round(clip.height / clip.width, 3), len(svg) // 1024, 'КБ')


N = '\u00a0'
BOOST = {  # мм: высота, ширина, толщина; нижняя строка слайда размеров
    'es2': dict(mm=(177, 90, 35), facts=[('до 3 000 А', 'пусковой ток'), ('30 000 мВт·ч', 'емкость батареи'), ('до 7 л', 'бензин, дизель до 4 л')]),
    'es19': dict(mm=(190, 95, 40), facts=[('3 300 А', 'пусковой ток'), ('29 600 мВт·ч', 'емкость батареи'), ('до 8 л', 'бензин, дизель до 7 л')]),
    'es29': dict(mm=(190, 95, 40), facts=[('5 000 А', 'пиковый ток'), ('59 000 мВт·ч', 'емкость батареи'), ('от 8 л', 'бензин, дизель от 7 л')]),
    'es55': dict(mm=(205, 105, 68), facts=[('до 8 000 А', 'пусковой ток'), ('72 000+ мВт·ч', 'емкость батареи'), ('любой', 'бензин и дизель, 12 В')]),
    'es99': dict(mm=(205, 105, 68), facts=[('до 5 000 А', 'пусковой ток'), ('45 000+ мВт·ч', 'емкость батареи'), ('до 8 л', 'бензин, дизель до 7 л')]),
}
# подпись: вид линии, сторона, название, пояснение, точка на корпусе в долях, мини-вид, высота подписи (для elbow)
# h: прямая на высоте точки; top и bot: над корпусом и под ним; elbow: вбок и вверх к точке
COMMON = [('top', 'r', 'Разъемы', '2 USB, Type-C и провода', .62, .012, 'ports')]
PLACE = {
    'es2': [('top', 'r', 'Разъемы', 'USB, Type-C и провода', .6, .012, 'ports'), ('h', 'l', 'Дисплей', 'заряд в процентах', .32, .3, ''), ('h', 'l', 'Кнопка', 'питание и фонарь', .42, .55, ''), ('bot', 'r', 'Фонарь', '700 лм', .6, .988, 'lamp')],
    'es19': COMMON + [('h', 'r', 'Индикатор', 'четыре точки заряда', .66, .507, ''), ('h', 'l', 'Кнопка', 'питание и фонарь', .42, .579, ''), ('bot', 'r', 'Фонарь', '700 лм и SOS', .62, .988, 'lamp')],
    'es29': COMMON + [('h', 'r', 'Индикатор', 'четыре точки заряда', .66, .507, ''), ('h', 'l', 'Кнопка', 'питание и фонарь', .42, .579, ''), ('bot', 'r', 'Фонарь', '1 000 лм и SOS', .62, .988, 'lamp')],
}
for m in ('es55', 'es99'):
    PLACE[m] = [('top', 'l', 'Компрессор', 'шланг сверху', .5, .012, ''), ('h', 'l', 'Провода', 'гнездо сбоку', .02, .5, 'boost'), ('bot', 'l', 'Фонарь', '1 000 лм, три лампы', .5, .988, ''),
                ('h', 'r', 'Дисплей', 'заряд и давление', .74, .27, ''), ('h', 'r', 'Зарядка', 'USB и Type-C', .98, .5, 'usb'), ('elbow', 'r', 'Кнопки', 'фонарь, насос, давление', .71, .55, '', .87)]
CSS = '''*{box-sizing:border-box;margin:0}html,body{background:#fff!important}
.s{position:relative;width:1000px;height:1000px;background:#fff;color:#111;overflow:hidden;font-family:inherit}
.s img,.s svg{position:absolute}.t{position:absolute;left:44px;top:32px;font-size:60px;font-weight:600;letter-spacing:-.035em;line-height:1.05;white-space:nowrap}
.d{position:absolute;background:#111}.v{position:absolute;font-size:36px;font-weight:600;line-height:1;white-space:nowrap;letter-spacing:-.02em;translate:-50% -50%}.v--h{rotate:-90deg;padding:0 12px;background:#fff}
.c{position:absolute;text-wrap:balance}.c b{display:block;font-size:38px;font-weight:600;line-height:1.1;letter-spacing:-.025em}.c span{display:block;margin-top:4px;font-size:33px;line-height:1.14;letter-spacing:-.01em;color:#555}
.f{position:absolute;left:44px;right:44px;bottom:40px;display:grid;grid-template-columns:repeat(3,auto);justify-content:space-between;gap:20px;padding-top:24px;border-top:2px solid #111}
.f b{display:block;font-size:42px;font-weight:600;line-height:1;letter-spacing:-.035em;white-space:nowrap}.f span{display:block;margin-top:10px;font-size:33px;line-height:1.1;letter-spacing:-.01em;color:#555;white-space:nowrap}'''
nb = lambda s: re.sub(r' (мм|лм|А|л|В|мин|часа?|мВт·ч)(?![а-я])', N + r'\1', s).replace('до ', 'до' + N).replace('от ', 'от' + N).replace('Type-C', '<i style="font-style:normal;white-space:nowrap">Type-C</i>')
facts = lambda f: '<div class="f">' + ''.join(f'<div><b>{nb(a)}</b><span>{nb(b)}</span></div>' for a, b in f) + '</div>'
bar = lambda x, y, w, h: f'<i class="d" style="left:{x:.0f}px;top:{y:.0f}px;width:{w:.0f}px;height:{h:.0f}px"></i>'
label = lambda x, y, w, a, b, up=False: f'<div class="c" style="left:{x:.0f}px;{"bottom" if up else "top"}:{1000 - y if up else y:.0f}px;width:{w:.0f}px"><b>{nb(a)}</b>' + (f'<span>{nb(b)}</span>' if b else '') + '</div>'


def dim_h(x, y, h, t):
    return bar(x - 1, y, 2, h) + bar(x - 10, y, 20, 2) + bar(x - 10, y + h - 2, 20, 2) + f'<b class="v v--h" style="left:{x:.0f}px;top:{y + h / 2:.0f}px">{t}</b>'


def dim_w(x, y, w, t):
    return bar(x, y - 1, w, 2) + bar(x, y - 10, 2, 20) + bar(x + w - 2, y - 10, 2, 20) + f'<b class="v" style="left:{x + w / 2:.0f}px;top:{y + 32:.0f}px">{t}</b>'


def line(pts, body=None):  # снаружи линия черная, поверх корпуса (body: x0, y0, x1, y1) белая
    p = ' '.join(f'{x:.1f},{y:.1f}' for x, y in pts); x, y = pts[-1]
    s = f'<polyline points="{p}" fill="none" stroke="#111" stroke-width="2"/>'
    if body:
        k = f'k{abs(hash((p, body)))}'; s += f'<clipPath id="{k}"><rect x="{body[0]:.1f}" y="{body[1]:.1f}" width="{body[2] - body[0]:.1f}" height="{body[3] - body[1]:.1f}"/></clipPath><polyline clip-path="url(#{k})" points="{p}" fill="none" stroke="#fff" stroke-width="2.5"/>'
    return s + f'<circle cx="{x:.1f}" cy="{y:.1f}" r="11" fill="#A6FF00" stroke="#111" stroke-width="2.5"/>'


svg = lambda g: f'<svg style="inset:0" width="1000" height="1000">{g}</svg>'


def photo(name, x, y, w):
    return f'<img src="/assets/img/studio/{name}.webp" style="left:{x}px;top:{y}px;width:{w}px;height:{w}px">', (lambda v: x + w * v / 100), (lambda v: y + w * v / 100)


def vacuums():  # векторной схемы нет: студийное фото, точки в процентах снимка
    im, X, Y = photo('pvc1-2', -80, 34, 820); h = im + dim_h(X(42.6) - 56, Y(8), Y(91.9) - Y(8), nb('352 мм')); g = ''
    for a, b, x, y in (('Сопло', 'для шланга, щеток и сопел обдува', 54, 11), ('Контейнер', 'циклон, фильтр грубой очистки и HEPA', 55.5, 29), ('Корпус', 'алюминий, черный или оранжевый', 55.5, 48), ('Кнопки', 'всасывание и обдув, рядом заряд', 53, 69)):
        h += label(480, Y(y) + 12, 480, a, b); g += line([(960, Y(y)), (X(x), Y(y))], (X(42.6), 0, X(57.2), 1000))
    yield 'pvc1-scheme', h + svg(g) + facts([('до 40 мин', 'работа на заряде'), ('2,5 часа', 'зарядка по Type-C'), ('445 мм', 'гибкий шланг')])
    im, X, Y = photo('pvc7-2', 130, 128, 700); g = ''
    h = '<div class="t">' + nb('200 × 205 × 65 мм') + '</div>' + im + dim_h(X(92) + 60, Y(11.3), Y(88.6) - Y(11.3), nb('205 мм'))
    for a, x, y, lx in (('Сопло', 13, 19.4, 0), ('Контейнер', 38, 20, 0), ('Обдув', 90.5, 20, -100)):
        h += label(X(x) + (lx or -4), 116, 300, a, ''); g += line([(X(x), 166), (X(x), Y(y))], a != 'Сопло' and (0, Y(12.8), 1000, 1000))
    for a, b, x, y in (('Кнопка', 'три режима, рядом индикатор', 66.3, 45.8), ('Зарядка', 'Type-C в торце рукоятки', 69, 87)):
        h += label(60, Y(y) + 12, 440, a, b); g += line([(60, Y(y)), (X(x), Y(y))])
    yield 'pvc7-scheme', h + svg(g) + facts([('до 40 мин', 'работа на заряде'), ('4 часа', 'зарядка по Type-C'), ('2 фильтра', 'сетка и складчатый')])
    im, X, Y = photo('pvc8-2', -10, -70, 1020); g = ''; h = im
    h += '<div class="t">' + 'Как устроен PVC-8' + '</div>' + label(X(61.8), 170, 330, 'Кнопка', 'включает одним нажатием'); g += line([(X(61.8) - 14, 176), (X(61.8) - 14, Y(37.4))])
    for a, b, x, y, w in (('Сопло', 'для шланга и насадок', 12, 55, 240), ('Контейнер', 'съемный, внутри сетка и складчатый фильтр', 36, 55, 480)):
        h += label(X(x) + 14, 664, w, a, b); g += line([(X(x), 780), (X(x), Y(y))], (0, 0, 1000, Y(62.6)))
    yield 'pvc8-scheme', h + svg(g) + facts([('до 20 мин', 'работа на заряде'), ('3,5 часа', 'зарядка по Type-C'), ('2 фильтра', 'сетка и складчатый')])


def slides(vdir, out):
    view = lambda n: 'data:image/svg+xml;base64,' + base64.b64encode(open(os.path.join(vdir, n + '.svg'), 'rb').read()).decode()
    img = lambda n, x, y, w, h=0: f'<img src="{view(n)}" style="left:{x:.1f}px;top:{y:.1f}px;width:{w:.1f}px;height:{f"{h:.1f}px" if h else "auto"}">'
    res = {}
    for m, c in BOOST.items():
        mm = c['mm']; H = 580; k = H / mm[0]; w, d = mm[1] * k, mm[2] * k; y = 150; gap = 130; x1 = 500 - (w + gap + d) / 2 + 30; x2 = x1 + w + gap
        res[m + '-size'] = '<div class="t">' + nb(' × '.join(map(str, mm)) + ' мм') + '</div>' + img(m + '-front', x1, y, w, H) + img(m + '-side', x2, y, d, H) \
            + dim_h(x1 - 60, y, H, nb(f'{mm[0]} мм')) + dim_w(x1, y + H + 30, w, nb(f'{mm[1]} мм')) + dim_w(x2, y + H + 30, d, nb(f'{mm[2]} мм')) + facts(c['facts'])
        H = 780; w = H * mm[1] / mm[0]; x0 = 490 - w / 2; y0 = 110; x1 = x0 + w; h = img(m + '-front', x0, y0, w, H); g = ''
        for kind, side, a, b, px, py, mini, *ly in PLACE[m]:
            L, R = (40, x0 - 28) if side == 'l' else (x1 + 28, 964); far, tx, ty, W = (L if side == 'l' else R), x0 + px * w, y0 + py * H, R - L
            mw = 120 if mini in ('usb', 'boost') else W if mini else 0; mh = mw * (1.3 if mini in ('usb', 'boost') else .4) + 12 if mini else 0
            if kind == 'bot':
                y = 946; h += label(L, y - 12, W, a, b, True) + (img(m + '-' + mini, L, 738, mw) if mini else '')
            else:
                y = {'h': ty, 'top': 54, 'elbow': y0 + ly[0] * H if ly else 0}[kind]; h += (img(m + '-' + mini, L, y + 16, mw) if mini else '') + label(L, y + 12 + mh, W, a, b)
            g += line([(far, y), (tx, y), (tx, ty)] if kind != 'h' else [(far, y), (tx, ty)], (x0, y0 + 1, x1, y0 + H - 1))
        res[m + '-parts'] = h + svg(g)
    res.update(vacuums())
    json.dump({'css': CSS, 'slides': res}, open(out, 'w', encoding='utf-8'), ensure_ascii=False); print(len(res), 'слайдов', os.path.getsize(out) // 1024, 'КБ')


def webp(src):
    from PIL import Image
    out = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../store/assets/img/scheme'); os.makedirs(out, exist_ok=True)
    for p in sorted(glob.glob(os.path.join(src, '*.png'))):
        im = Image.open(p).convert('RGB').resize((1600, 1600), Image.LANCZOS); n = os.path.join(out, os.path.basename(p)[:-4] + '.webp')
        im.save(n, quality=88, method=6); im.resize((288, 288), Image.LANCZOS).save(n + '.thumb.webp', quality=82, method=6); print(os.path.basename(n), os.path.getsize(n) // 1024, 'КБ')


if __name__ == '__main__':
    {'views': views, 'slides': slides, 'webp': webp}[sys.argv[1]](*sys.argv[2:])
