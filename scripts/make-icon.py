#!/usr/bin/env python3
"""Draws the original ChatTrail icon (128x128 PNG) with no dependencies: a chat bubble shaped like a chattrail door."""
import zlib, struct, math, pathlib
N, SS = 128, 4
def inside_rr(x, y, x0, y0, x1, y1, r):
    cx = min(max(x, x0 + r), x1 - r); cy = min(max(y, y0 + r), y1 - r)
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r and x0 <= x <= x1 and y0 <= y <= y1
def color(x, y):
    # background rounded square with vertical gradient
    if not inside_rr(x, y, 0, 0, 128, 128, 26): return None
    t = y / 128
    bg = (int(40 + 30 * t), int(48 + 10 * t), int(120 + 60 * (1 - t)))
    # bubble: circle + tail
    cx, cy, R = 64, 58, 38
    d = math.hypot(x - cx, y - cy)
    tail = (x - 40) > 0 and (y - 84) > 0 and (y - 84) < 22 and (x - 40) < (22 - (y - 84)) * 1.1 and x < 66
    if d <= R or tail:
        if abs(d - 27) < 3.2: return (60, 70, 160)          # chattrail ring
        for k in range(8):                                    # bolts
            a = k * math.pi / 4
            if math.hypot(x - (cx + 33 * math.cos(a)), y - (cy + 33 * math.sin(a))) < 2.6: return (60, 70, 160)
        if math.hypot(x - cx, y - (cy - 5)) < 7 or (abs(x - cx) < 3.5 and cy - 5 < y < cy + 12): return (60, 70, 160)  # keyhole
        return (245, 246, 255)
    return bg
px = []
for j in range(N):
    row = bytearray([0])
    for i in range(N):
        acc = [0, 0, 0, 0]
        for sj in range(SS):
            for si in range(SS):
                c = color(i + (si + .5) / SS, j + (sj + .5) / SS)
                if c: acc[0] += c[0]; acc[1] += c[1]; acc[2] += c[2]; acc[3] += 255
        n = SS * SS; a = acc[3] / n
        row += bytes([int(acc[0] / max(1, acc[3] / 255)), int(acc[1] / max(1, acc[3] / 255)), int(acc[2] / max(1, acc[3] / 255)), int(a)]) if a else bytes(4)
    px.append(bytes(row))
def chunk(t, d): return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
png = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', N, N, 8, 6, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(b''.join(px), 9)) + chunk(b'IEND', b'')
out = pathlib.Path(__file__).resolve().parent.parent / 'media' / 'icon.png'
out.write_bytes(png); print('wrote', out)
