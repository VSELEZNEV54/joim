"""Галерея карточки товара из ретушированных съемок бренда (белый фон).

  python3 .claude/tools/studio.py ПАПКА_С_ОРИГИНАЛАМИ [id товара ...]

Оригиналы скачаны через yadisk.py get (имя файла = путь на диске через «__»). На выходе store/assets/img/studio/:
  <id>-<номер>.webp            квадрат 1400 px, чистый белый фон, товар в центре с одинаковыми полями;
                               крупные планы, обрезанные краем снимка, идут на всю ширину (edge: true в products.json)
  <id>-<номер>.webp.thumb.webp миниатюра 144 px для ленты галереи
  <id>-kit.webp                комплект для светлой карточки «Комплектация», поля обрезаны
Заодно обновляет поля gallery и kitImg в src/data/products.json. Нужны Pillow и numpy.
"""
import json, os, sys, glob, unicodedata
from concurrent.futures import ProcessPoolExecutor
import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = os.path.join(ROOT, 'store/assets/img/studio')
DATA = os.path.join(ROOT, 'src/data/products.json')
SIDE = 1400

# id: (метка съемки в имени файла, [(кадр, подпись)], кадр комплекта, подпись комплекта)
SETS = {
  'es2': ('ES-99)__ФОТОШОП__ES-2__', [
    ('4Y8A0808ф', 'ES-2 вполоборота: зеленые накладки, дисплей показывает заряд 87%'),
    ('4Y8A0809ф', 'ES-2 спереди: дисплей и кнопка питания'),
    ('4Y8A0818', 'ES-2 с подключенными пусковыми проводами'),
    ('4Y8A0811', 'ES-2: разъемы USB, Type-C и гнездо для проводов под крышкой'),
    ('4Y8A0820', 'ES-2: фонарь на торце'),
    ('4Y8A0810', 'ES-2 сзади'),
    ('4Y8A0804', 'ES-2 и провода в открытом чехле')], '4Y8A0805', 'Комплект ES-2: чехол, устройство, пусковые провода, адаптер и кабель'),
  'es29': ('ES-29)__ФОТОШОП__', [
    ('4Y8A4346', 'ES-29 вполоборота: черный корпус и лаймовая крышка разъемов'),
    ('4Y8A4348', 'ES-29 спереди: четыре точки индикатора и кнопка питания'),
    ('4Y8A4362', 'ES-29 с подключенными пусковыми проводами'),
    ('4Y8A4350', 'ES-29: разъемы USB, Type-C и гнездо для проводов под крышкой'),
    ('4Y8A4352', 'ES-29: фонарь на торце'),
    ('4Y8A4347', 'ES-29 сзади'),
    ('4Y8A4326', 'ES-29 и провода в открытом кейсе')], '4Y8A4330', 'Комплект ES-29: кейс, устройство, пусковые провода, адаптер и кабель'),
  'es55': ('ES-99)__ФОТОШОП__ES-55__', [
    ('4Y8A0731фв', 'ES-55 вполоборота: дисплей с зарядом и давлением'),
    ('4Y8A0750ф', 'ES-55 с подключенным шлангом компрессора'),
    ('4Y8A0743', 'ES-55 с подключенными пусковыми проводами'),
    ('4Y8A0733фф', 'ES-55 спереди: дисплей и кнопки управления'),
    ('4Y8A0753', 'ES-55: разъемы USB и Type-C под крышкой'),
    ('4Y8A0754', 'ES-55: фонарь и боковые лампы на торце'),
    ('4Y8A0734', 'ES-55 сзади'),
    ('4Y8A0717', 'ES-55, провода и шланг в открытом чехле')], '4Y8A0718', 'Комплект ES-55: чехол, устройство, пусковые провода, шланг компрессора, насадки и адаптер'),
  'es99': ('ES-99)__ФОТОШОП__ES-99__', [
    ('4Y8A0774фф', 'ES-99 вполоборота: зеленые накладки, дисплей с зарядом и давлением'),
    ('4Y8A0790ф', 'ES-99 с подключенным шлангом компрессора'),
    ('4Y8A0783', 'ES-99 с подключенными пусковыми проводами'),
    ('4Y8A0775фы', 'ES-99 спереди: дисплей и кнопки управления'),
    ('4Y8A0792', 'ES-99: разъемы USB и Type-C под крышкой'),
    ('4Y8A0793', 'ES-99: фонарь и боковые лампы на торце'),
    ('4Y8A0776', 'ES-99 сзади'),
    ('4Y8A0769', 'ES-99, провода и шланг в открытом чехле')], '4Y8A0770', 'Комплект ES-99: чехол, устройство, пусковые провода, шланг компрессора, насадки и адаптер'),
  'pvc1': ('PVC-', [
    ('orange:4Y8A3344', 'PVC-1 в оранжевом корпусе'),
    ('black:4Y8A2086ы', 'PVC-1 в черном корпусе'),
    ('orange:4Y8A3347', 'PVC-1 вполоборота: прозрачный контейнер и сопло'),
    ('black:4Y8A2110в', 'PVC-1: дисплей с зарядом и кнопки'),
    ('orange:4Y8A3366', 'PVC-1 с гибким шлангом'),
    ('black:4Y8A2125', 'PVC-1: контейнер открыт, видно фильтр'),
    ('orange:4Y8A3363', 'PVC-1: корпус и контейнер раздельно'),
    ('black:4Y8A1943', 'PVC-1 и насадки в открытом кейсе')], 'black:4Y8A2174', 'Комплект PVC-1: кейс, пылесос со шлангом, насадки, адаптер и кабель'),
  'pvc7': ('ФОТОШОП__PVC-7__', [
    ('4Y8A3417', 'PVC-7 вполоборота: прозрачный контейнер, кнопка на рукоятке'),
    ('4Y8A3412', 'PVC-7 сбоку'),
    ('4Y8A3427', 'PVC-7: индикатор заряда и мощности на рукоятке'),
    ('4Y8A3422', 'PVC-7: сопло для обдува с зеленым кольцом'),
    ('4Y8A3431', 'PVC-7: контейнер снят с корпуса'),
    ('4Y8A3411', 'PVC-7: контейнер и два фильтра'),
    ('4Y8A3457', 'PVC-7: насадки для уборки'),
    ('4Y8A3456', 'PVC-7: сопла для обдува')], '4Y8A3388', 'Комплект PVC-7: кейс, пылесос, насадки, сопла, адаптер и кабель'),
  'pvc8': ('PVC-8)__ФОТОШОП__', [
    ('4Y8A1482', 'PVC-8 вполоборота: затемненный контейнер и кнопка на ручке'),
    ('4Y8A1481', 'PVC-8 сбоку'),
    ('4Y8A1492', 'PVC-8 в руке: кнопка под большим пальцем'),
    ('4Y8A1513', 'PVC-8 с гибким шлангом и щелевой насадкой'),
    ('4Y8A1501', 'PVC-8: контейнер снят с корпуса'),
    ('4Y8A1523', 'PVC-8: контейнер и два фильтра'),
    ('4Y8A1497', 'PVC-8: зарядка по Type-C'),
    ('4Y8A1463', 'PVC-8 в открытом кейсе')], '4Y8A1520', 'Комплект PVC-8: кейс, пылесос, шланг, насадки, адаптер и кабель'),
}
MARK = {'orange': 'ФОТОШОП__PVC-1 orange__', 'black': 'PVC-1)__ФОТОШОП__'}


def find(src, mark, stem):
    if ':' in stem: k, stem = stem.split(':'); mark = MARK[k]
    hit = [p for p in glob.glob(os.path.join(glob.escape(src), '*')) if mark in (n := unicodedata.normalize('NFC', os.path.basename(p)))
           and os.path.splitext(n.rsplit('__', 1)[1])[0] == stem]
    if len(hit) != 1: raise SystemExit(f'{mark}{stem}: найдено файлов {len(hit)}')
    return hit[0]


def white(path):
    """Чистый белый фон: точка белого 248, дальше границы товара."""
    a = np.asarray(Image.open(path).convert('RGB')).astype(np.float32) * (255 / 248)
    a = a.clip(0, 255).astype(np.uint8); m = a.min(2) < 238
    ys = np.where(m.sum(1) > 6)[0]; xs = np.where(m.sum(0) > 6)[0]
    return a, xs[0], ys[0], xs[-1] + 1, ys[-1] + 1


def frame(job):
    path, dst = job
    a, x0, y0, x1, y1 = white(path); H, W = a.shape[:2]; im = Image.fromarray(a)
    edge = bool(x0 < 12 or x1 > W - 12 or y0 < 12 or y1 > H - 12)
    if edge:  # крупный план: квадрат во всю ширину снимка вокруг товара
        y = int(min(max((y0 + y1) / 2 - W / 2, 0), H - W)); im = im.crop((0, y, W, y + W))
    else:
        s = int(max(x1 - x0, y1 - y0) / .84); im = im.crop((x0, y0, x1, y1)); q = Image.new('RGB', (s, s), '#fff')
        q.paste(im, ((s - im.width) // 2, (s - im.height) // 2)); im = q
    im.resize((SIDE, SIDE), Image.LANCZOS).save(dst, quality=82, method=5)
    im.resize((144, 144), Image.LANCZOS).save(dst + '.thumb.webp', quality=78, method=5)
    return edge


def kit(job):
    path, dst = job
    a, x0, y0, x1, y1 = white(path); im = Image.fromarray(a[y0:y1, x0:x1]); im = im.resize((SIDE, round(im.height * SIDE / im.width)), Image.LANCZOS)
    im.save(dst, quality=84, method=5); return im.size


if __name__ == '__main__':
    src = sys.argv[1]; ids = sys.argv[2:] or list(SETS); os.makedirs(OUT, exist_ok=True)
    raw = open(DATA, encoding='utf-8').read(); data = json.loads(raw)
    ps = data['products']; by = ps if isinstance(ps, dict) else {p['id']: p for p in ps}
    with ProcessPoolExecutor(6) as ex:
        for i in ids:
            mark, shots, kshot, kalt = SETS[i]
            edges = ex.map(frame, [(find(src, mark, s), os.path.join(OUT, f'{i}-{n}.webp')) for n, (s, _) in enumerate(shots, 1)])
            ks = ex.submit(kit, (find(src, mark, kshot), os.path.join(OUT, f'{i}-kit.webp'))).result()
            keep = [g for g in by[i]['gallery'] if '/photo-' in g['src'] or g.get('video')]
            by[i]['gallery'] = [dict(src=f'/assets/img/studio/{i}-{n}.webp', w=SIDE, h=SIDE, bg='studio', **({'edge': True} if e else {}), alt=alt)
                                for n, ((_, alt), e) in enumerate(zip(shots, edges), 1)] + keep
            by[i]['kitImg'] = dict(src=f'/assets/img/studio/{i}-kit.webp', w=ks[0], h=ks[1], alt=kalt, studio=True)
            print(i, len(shots), 'кадров, комплект', ks)
    open(DATA, 'w', encoding='utf-8').write(json.dumps(data, ensure_ascii=False, indent=2) + '\n')
