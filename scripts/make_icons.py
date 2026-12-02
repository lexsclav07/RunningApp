# Renders the app icon set from SVG with headless Chrome: python3 scripts/make_icons.py assets/images
import os, subprocess, sys, tempfile
OUT = sys.argv[1]
TMP = tempfile.mkdtemp(prefix='ghostpace-icons-')
MINT = '#5EE6D0'
PTS = [(292, 318), (548, 214), (790, 330), (742, 596), (530, 790), (290, 716), (226, 500)]
YOU, GHOST = PTS[3], PTS[2]

def catmull_rom_closed(pts):
    # closed Catmull-Rom spline through pts as cubic Béziers (continuous tangents, no kinks)
    n = len(pts)
    d = f'M {pts[0][0]} {pts[0][1]} '
    for i in range(n):
        p0, p1, p2, p3 = pts[(i - 1) % n], pts[i], pts[(i + 1) % n], pts[(i + 2) % n]
        c1 = (p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6)
        c2 = (p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6)
        d += f'C {c1[0]:.1f} {c1[1]:.1f}, {c2[0]:.1f} {c2[1]:.1f}, {p2[0]} {p2[1]} '
    return d + 'Z'

LOOP = catmull_rom_closed(PTS)

def motif(color=MINT, you='#FFFFFF', ghost='#FFFFFF', ring='#0B0E0F', scale=1.0, mono=False):
    # route loop, the faded ghost earlier on the loop, and you (solid) further along
    t = f'translate(512 512) scale({scale}) translate(-512 -512)'
    ring_el = '' if mono else f'<circle cx="{YOU[0]}" cy="{YOU[1]}" r="88" fill="{ring}"/>'
    ghost_ring = '' if mono else f'<circle cx="{GHOST[0]}" cy="{GHOST[1]}" r="74" fill="{ring}"/>'
    return f'''<g transform="{t}">
      <path d="{LOOP}" fill="none" stroke="{color}" stroke-width="62" stroke-linejoin="round" stroke-linecap="round"/>
      {ghost_ring}
      <circle cx="{GHOST[0]}" cy="{GHOST[1]}" r="54" fill="{ghost}" fill-opacity="{0.5 if mono else 0.22}" stroke="{ghost}" stroke-opacity="{0.9 if mono else 0.75}" stroke-width="10" stroke-dasharray="{'none' if mono else '18 12'}"/>
      {ring_el}
      <circle cx="{YOU[0]}" cy="{YOU[1]}" r="66" fill="{you}"/>
    </g>'''

BG = '''<defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
  <stop offset="0" stop-color="#1C2224"/><stop offset="1" stop-color="#040606"/></linearGradient></defs>
  <rect width="1024" height="1024" fill="url(#bg)"/>'''

def svg(body, size=1024):
    return f'<svg xmlns="http://www.w3.org/2000/svg" width="{size}" height="{size}" viewBox="0 0 1024 1024">{body}</svg>'

def render(name, body, size=1024, transparent=False):
    html = os.path.join(TMP, name + '.html')
    with open(html, 'w') as f:
        f.write(f'<html><body style="margin:0;background:transparent">{svg(body, size)}</body></html>')
    out = os.path.join(OUT, name + '.png')
    subprocess.run(['google-chrome', '--headless=new', '--disable-gpu', '--hide-scrollbars', f'--window-size={size},{size}',
                    '--default-background-color=00000000' if transparent else '--default-background-color=000000ff',
                    f'--screenshot={out}', 'file://' + html], check=True, capture_output=True)
    return out

render('icon', BG + motif())
render('android-icon-background', BG)
render('android-icon-foreground', motif(scale=0.62), transparent=True)
render('android-icon-monochrome', motif(color='#FFFFFF', scale=0.62, mono=True), transparent=True)
render('splash-icon', motif(), transparent=True)
render('favicon', BG + motif(), size=48)
print('done')
