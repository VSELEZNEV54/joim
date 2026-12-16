# Скачивает файл с CDN Higgsfield кусками по 14 000 байт в много потоков: из этой сети одно соединение встает после ~16 КБ.
# Использование: python3 -I .claude/tools/cdn-get.py <url> <out> ; проверяет размер и md5 по ETag.
import sys, hashlib, urllib.request, concurrent.futures as cf

url, out = sys.argv[1], sys.argv[2]
CH = 14000

def head():
    req = urllib.request.Request(url, method='HEAD')
    with urllib.request.urlopen(req, timeout=15) as r:
        return int(r.headers['Content-Length']), (r.headers.get('ETag') or '').strip('"')

def part(i):
    a = i * CH
    b = min(size, a + CH) - 1
    for _ in range(8):
        try:
            req = urllib.request.Request(url, headers={'Range': f'bytes={a}-{b}'})
            with urllib.request.urlopen(req, timeout=4) as r:
                d = r.read()
            if len(d) == b - a + 1:
                return i, d
        except Exception:
            pass
    raise RuntimeError(f'кусок {i} не скачался')

size, etag = head()
n = (size + CH - 1) // CH
buf = [None] * n
with cf.ThreadPoolExecutor(64) as ex:
    for i, d in ex.map(part, range(n)):
        buf[i] = d
data = b''.join(buf)
md5 = hashlib.md5(data).hexdigest()
ok = len(data) == size and (not etag or '-' in etag or md5 == etag)
open(out, 'wb').write(data)
print(out, len(data), 'ok' if ok else f'MISMATCH md5 {md5} etag {etag}')
