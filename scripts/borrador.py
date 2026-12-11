"""Borradores de publicación para la cuenta de memes (no publica nada; eso lo hace scripts/publicar.py).

  python scripts/borrador.py URL "idea del chiste"
  python scripts/borrador.py URL "idea" --rotulo "texto del rótulo" --autor usuario --hora "2026-12-04 21:00"
  python scripts/borrador.py URL "idea" --archivo ruta\\al\\video.mp4   # si yt-dlp no puede bajarlo (p. ej. fotos de X)

Qué hace:
  1. Descarga el vídeo o la foto del enlace (X, Instagram o TikTok) con yt-dlp en descargas/<id>/. Esa carpeta se
     trata como no fiable: solo se leen los campos que hacen falta del .info.json y el medio se comprueba antes de editarlo.
  2. Lo edita para que no sea un republicado tal cual: rótulo propio arriba (la idea del chiste), fondo desenfocado,
     montaje en vertical (reel 1080x1920 o foto 1080x1350) y crédito al autor abajo. Quita los metadatos.
  3. Redacta el pie con crédito al autor y propone la hora con la misma puntuación que igPuntuacionHoras (instagram.js):
     IG_HUECOS_BASE + seguidores en línea + rendimiento propio de los últimos 90 días, separada 3 h de lo ya publicado
     y de los otros borradores pendientes.
  4. Deja borradores/<id>.mp4|.jpg y borradores/<id>.json. Las carpetas borradores/ y descargas/ no se suben al repo.

Memes propios, tal cual (sin rótulo ni montaje, mismas proporciones):
  python scripts/borrador.py carpeta                      # un borrador por cada archivo nuevo de la carpeta de memes
  python scripts/borrador.py carpeta --pie "texto" --hora "2026-12-03 21:00"
  La carpeta es C:\\Users\\jandr\\Downloads\\memes (o la variable MEMES_CARPETA, o --dir). Las fotos se pasan a JPEG
  (la API no admite PNG) con los mismos píxeles; solo si la proporción se sale de lo que acepta el feed
  (de 4:5 a 1,91:1) se añaden bandas blancas, sin recortar ni deformar. Los vídeos mp4 se copian sin tocar.

Necesita yt-dlp y ffmpeg en el PATH (o yt-dlp como módulo de Python) y Pillow.
"""
import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import unicodedata
import urllib.parse
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
for _s in (sys.stdout, sys.stderr):  # la consola de Windows no es UTF-8
    _s.reconfigure(encoding='utf-8', errors='replace')
import instagram  # noqa: E402  (tema_de, leer_csv, leer_json)

REPO = Path(__file__).resolve().parent.parent
BORRADORES = REPO / 'borradores'
DESCARGAS = REPO / 'descargas'

PLATAFORMAS = {
    'x.com': 'X', 'www.x.com': 'X', 'mobile.x.com': 'X', 'twitter.com': 'X', 'www.twitter.com': 'X', 'mobile.twitter.com': 'X',
    'instagram.com': 'Instagram', 'www.instagram.com': 'Instagram',
    'tiktok.com': 'TikTok', 'www.tiktok.com': 'TikTok', 'm.tiktok.com': 'TikTok', 'vm.tiktok.com': 'TikTok', 'vt.tiktok.com': 'TikTok',
}
EXT_VIDEO = {'.mp4', '.mov', '.webm', '.mkv', '.m4v'}
EXT_FOTO = {'.jpg', '.jpeg', '.png', '.webp'}
MAX_BYTES = 300 * 1024 * 1024
MAX_SEGUNDOS = 180  # los reels de la API admiten más, pero un meme largo no funciona
HANDLE = re.compile(r'^[A-Za-z0-9._]{1,30}$')

# Igual que IG_HUECOS_BASE en instagram.js (días: lunes = 0).
HUECOS_BASE = [
    {'dias': [0, 1, 2, 3, 4], 'ini': 14, 'fin': 15.5, 'peso': 0.85, 'por': 'salida de clase y comida'},
    {'dias': [0, 1, 2, 3, 4, 6], 'ini': 21, 'fin': 23.5, 'peso': 1, 'por': 'después de cenar, el pico del día'},
    {'dias': [0, 1, 2, 3, 4], 'ini': 18.5, 'fin': 20, 'peso': 0.75, 'por': 'tarde, vuelta a casa'},
    {'dias': [5, 6], 'ini': 12, 'fin': 14, 'peso': 0.8, 'por': 'mañana de fin de semana'},
    {'dias': [4, 5], 'ini': 22, 'fin': 24.5, 'peso': 0.95, 'por': 'noche de viernes y sábado (más tarde)'},
]
DIAS = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo']
HASHTAGS = {'videojuegos': '#gaming', 'deportes': '#futbol', 'internacional': '#noticias', 'nacional': '#españa',
            'famosos': '#famosos', 'actualidad': '#actualidad', 'otros': '#humor'}


# ------------------------------------------------------------ hora de Madrid (sin depender de tzdata en Windows)
def offset_madrid(utc):
    """Horas de diferencia con UTC: +2 entre el último domingo de marzo y el de octubre (a la 01:00 UTC), si no +1."""
    def ultimo_domingo(mes):
        d = datetime(utc.year, mes, 31, 1, tzinfo=timezone.utc)
        return d - timedelta(days=(d.weekday() + 1) % 7)
    return 2 if ultimo_domingo(3) <= utc < ultimo_domingo(10) else 1


def a_madrid(utc):
    """datetime con zona → hora local de Madrid sin zona."""
    utc = utc.astimezone(timezone.utc)
    return (utc + timedelta(hours=offset_madrid(utc))).replace(tzinfo=None)


def madrid_iso(local):
    """Hora local de Madrid sin zona → texto ISO con su desfase (+01:00 o +02:00)."""
    utc_aprox = (local - timedelta(hours=1)).replace(tzinfo=timezone.utc)
    off = offset_madrid(utc_aprox)
    return local.replace(tzinfo=timezone(timedelta(hours=off))).isoformat(timespec='minutes')


def ahora_madrid():
    return a_madrid(datetime.now(timezone.utc))


# ------------------------------------------------------------ hora propuesta
def puntuaciones():
    """Matriz 7 x 24 igual que igPuntuacionHoras() de instagram.js."""
    limite = ahora_madrid() - timedelta(days=90)
    posts = []
    for p in instagram.leer_csv('publicaciones.csv'):
        if p.get('tipo') == 'historia':
            continue
        try:
            f, alc = datetime.strptime(p['fecha'][:16], '%Y-%m-%d %H:%M'), float(p['alcance'])
        except (KeyError, ValueError, TypeError):
            continue
        if f >= limite:
            posts.append((f, alc))
    med = mediana([a for _, a in posts]) or 1
    celdas = [[[] for _ in range(24)] for _ in range(7)]
    for f, a in posts:
        celdas[f.weekday()][f.hour].append(a / med)
    activos = (instagram.leer_json('audiencia.json', {}) or {}).get('activos')
    max_act = max(1, *[v for fila in activos for v in fila]) if activos else 1
    peso = min(1, len(posts) / 60)
    out = []
    for d in range(7):
        fila = []
        for h in range(24):
            noche = 2 <= h < 9
            base = max([0.1 if noche else 0.45] + [b['peso'] for b in HUECOS_BASE if d in b['dias'] and h + 0.5 >= b['ini'] and h < b['fin']])
            act = activos[d][h] / max_act if activos else base
            suyas = celdas[d][h]
            vecinos = [x for k in (h - 1, h, h + 1) for x in celdas[d][k % 24]]
            propio = min(2, mediana(suyas)) / 2 if len(suyas) >= 2 else min(2, mediana(vecinos)) / 2 if len(vecinos) >= 2 else None
            w = peso if len(suyas) >= 2 else peso / 2
            previo = 0.5 * act + 0.5 * base
            fila.append(((w * propio + (1 - w) * previo) if propio is not None else previo) * (0.3 if noche else 1))
        out.append(fila)
    return out, len(posts)


def mediana(v):
    v = sorted(x for x in v if x is not None)
    if not v:
        return None
    m = len(v) // 2
    return v[m] if len(v) % 2 else (v[m - 1] + v[m]) / 2


def ocupadas(excepto=None):
    """Horas ya usadas: publicaciones del feed y borradores pendientes."""
    horas = []
    for p in instagram.leer_csv('publicaciones.csv'):
        if p.get('tipo') != 'historia':
            try:
                horas.append(datetime.strptime(p['fecha'][:16], '%Y-%m-%d %H:%M'))
            except (KeyError, ValueError, TypeError):
                pass
    for b in leer_borradores():
        if b.get('id') != excepto and b.get('estado') == 'pendiente' and b.get('hora_propuesta'):
            horas.append(datetime.strptime(b['hora_propuesta'], '%Y-%m-%d %H:%M'))
    return horas


def proponer_hora(excepto=None):
    tabla, n = puntuaciones()
    ahora = ahora_madrid().replace(minute=0, second=0, microsecond=0)
    usadas = ocupadas(excepto)
    for alcance in (36, 72, 168):
        libres = [ahora + timedelta(hours=k) for k in range(1, alcance + 1)]
        libres = [t for t in libres if all(abs((t - u).total_seconds()) >= 3 * 3600 for u in usadas)]
        if libres:
            mejor = max(libres, key=lambda t: (tabla[t.weekday()][t.hour], -t.timestamp()))
            break
    else:
        mejor = ahora + timedelta(hours=1)
    hueco = next((b['por'] for b in HUECOS_BASE if mejor.weekday() in b['dias'] and mejor.hour + 0.5 >= b['ini'] and mejor.hour < b['fin']), None)
    fuente = 'con tus datos y el estudio' if n >= 20 else 'según el estudio (aún hay pocos datos tuyos)'
    motivo = f'{DIAS[mejor.weekday()]} {mejor:%H:%M}, puntuación {tabla[mejor.weekday()][mejor.hour]:.2f} {fuente}'
    if hueco:
        motivo += f'; hueco «{hueco}»'
    return mejor, motivo


# ------------------------------------------------------------ texto no fiable
def limpio(s, largo=200):
    """Texto de la descarga: sin caracteres de control ni de dirección, recortado."""
    if not isinstance(s, str):
        return ''
    s = ''.join(c for c in unicodedata.normalize('NFC', s) if unicodedata.category(c) not in ('Cc', 'Cf', 'Cs', 'Co'))
    return re.sub(r'\s+', ' ', s).strip()[:largo]


def plataforma_de(url):
    p = urllib.parse.urlsplit(url)
    if p.scheme != 'https' or (p.hostname or '').lower() not in PLATAFORMAS or p.username or p.password or p.port:
        sys.exit('El enlace tiene que ser https:// de X, Instagram o TikTok.')
    return PLATAFORMAS[p.hostname.lower()]


def autor_de_url(url, plataforma):
    partes = [x for x in urllib.parse.urlsplit(url).path.split('/') if x]
    if plataforma == 'X' and len(partes) >= 2 and partes[1] == 'status':
        cand = partes[0]
    elif plataforma == 'TikTok' and partes and partes[0].startswith('@'):
        cand = partes[0][1:]
    else:
        return None
    return cand if HANDLE.match(cand) and cand.lower() not in ('i', 'home') else None


def autor_de_info(info, plataforma):
    orden = {'TikTok': ('uploader', 'uploader_id', 'channel'), 'Instagram': ('channel', 'uploader_id', 'uploader'),
             'X': ('uploader_id', 'uploader', 'channel')}[plataforma]
    for k in orden:
        v = info.get(k)
        if isinstance(v, str) and HANDLE.match(v) and not v.isdigit():
            return v
    return None


# ------------------------------------------------------------ descarga (carpeta no fiable)
def yt_dlp():
    exe = shutil.which('yt-dlp')
    if exe:
        return [exe]
    r = subprocess.run([sys.executable, '-c', 'import yt_dlp'], capture_output=True, cwd=tempfile.gettempdir())
    if r.returncode == 0:
        return [sys.executable, '-m', 'yt_dlp']
    sys.exit('Falta yt-dlp: instálalo con  pip install -U yt-dlp  (o pasa el archivo con --archivo).')


def descargar(url, carpeta):
    cmd = yt_dlp() + ['--ignore-config', '--no-playlist', '--no-cookies-from-browser', '--max-filesize', str(MAX_BYTES),
                      '--restrict-filenames', '--no-mtime', '--write-info-json', '--no-write-comments',
                      '-f', 'bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/bv*+ba/b', '--merge-output-format', 'mp4',
                      '-P', str(carpeta), '-o', 'media.%(ext)s', '--', url]
    # cwd en una carpeta vacía: si yt-dlp va como módulo, Python no carga nada de la carpeta de la descarga.
    with tempfile.TemporaryDirectory() as vacia:
        r = subprocess.run(cmd, cwd=vacia, capture_output=True, text=True, encoding='utf-8', errors='replace')
    if r.returncode != 0:
        ultima = (r.stderr.strip().splitlines() or ['sin detalle'])[-1]
        sys.exit(f'yt-dlp no pudo bajarlo: {limpio(ultima, 300)}\n'
                 'Si es una foto (X e Instagram a veces no se dejan), guárdala y pásala con --archivo.')


def leer_info(carpeta):
    infos = [p for p in carpeta.glob('*.info.json') if p.is_file() and not p.is_symlink() and p.stat().st_size < 5_000_000]
    if not infos:
        return {}
    try:
        info = json.loads(infos[0].read_text(encoding='utf-8', errors='replace'))
    except ValueError:
        return {}
    return info if isinstance(info, dict) else {}


def elegir_medio(carpeta):
    medios = [p for p in carpeta.iterdir() if p.is_file() and not p.is_symlink() and p.suffix.lower() in EXT_VIDEO | EXT_FOTO]
    if not medios:
        sys.exit('No ha llegado ningún vídeo ni foto.')
    medio = max(medios, key=lambda p: p.stat().st_size)
    if medio.stat().st_size > MAX_BYTES:
        sys.exit('El archivo es demasiado grande.')
    return medio


def sondear_video(ruta):
    r = subprocess.run(['ffprobe', '-v', 'error', '-protocol_whitelist', 'file', '-show_entries',
                        'stream=codec_type,width,height:format=duration,format_name', '-of', 'json', str(ruta)],
                       capture_output=True, text=True, encoding='utf-8', errors='replace')
    try:
        datos = json.loads(r.stdout or '{}')
    except ValueError:
        datos = {}
    flujos = datos.get('streams') or []
    video = next((s for s in flujos if s.get('codec_type') == 'video'), None)
    if r.returncode != 0 or not video:
        sys.exit('El vídeo descargado no se puede leer (ffprobe lo rechaza).')
    dur = float((datos.get('format') or {}).get('duration') or 0)
    return {'ancho': video.get('width'), 'alto': video.get('height'), 'duracion': dur,
            'audio': any(s.get('codec_type') == 'audio' for s in flujos)}


def abrir_foto(ruta):
    from PIL import Image
    Image.MAX_IMAGE_PIXELS = 50_000_000
    try:
        with Image.open(ruta) as im:
            im.verify()
        im = Image.open(ruta)
        im.load()
    except Exception as e:
        sys.exit(f'La foto descargada no se puede leer: {limpio(str(e), 200)}')
    return im.convert('RGB')


# ------------------------------------------------------------ edición
def fuente(tam, negrita=True):
    from PIL import ImageFont
    nombres = ['impact.ttf', 'seguibl.ttf', 'arialbd.ttf', 'DejaVuSans-Bold.ttf', 'Arial Bold.ttf'] if negrita else ['arial.ttf', 'segoeui.ttf', 'DejaVuSans.ttf']
    for n in nombres:
        for base in ('C:/Windows/Fonts', '/usr/share/fonts/truetype/dejavu', '/Library/Fonts', '/System/Library/Fonts/Supplemental'):
            p = Path(base) / n
            if p.exists():
                return ImageFont.truetype(str(p), tam)
    return ImageFont.load_default(tam)


def partir(draw, texto, f, ancho):
    lineas, actual = [], ''
    for palabra in texto.split():
        prueba = f'{actual} {palabra}'.strip()
        if draw.textlength(prueba, font=f) <= ancho or not actual:
            actual = prueba
        else:
            lineas.append(actual)
            actual = palabra
    if actual:
        lineas.append(actual)
    return lineas


def capa(ancho, alto, rotulo, credito):
    """Capa transparente con la banda del rótulo arriba y el crédito abajo. Devuelve (imagen, alto_banda, alto_pie)."""
    from PIL import Image, ImageDraw
    im = Image.new('RGBA', (ancho, alto), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    margen = 60
    for tam in range(78, 37, -4):
        f = fuente(tam)
        lineas = partir(d, rotulo, f, ancho - 2 * margen)
        if len(lineas) <= 4 and all(d.textlength(x, font=f) <= ancho - 2 * margen for x in lineas):
            break
    interlinea = int(tam * 1.18)
    banda = max(int(alto * 0.16), 2 * 48 + interlinea * len(lineas))
    d.rectangle([0, 0, ancho, banda], fill=(255, 255, 255, 255))
    y = (banda - interlinea * len(lineas)) // 2
    for x in lineas:
        d.text(((ancho - d.textlength(x, font=f)) / 2, y), x, font=f, fill=(15, 15, 15, 255))
        y += interlinea
    fc = fuente(30, negrita=False)
    pie = 110
    t = limpio(credito, 80)
    w = d.textlength(t, font=fc)
    d.rounded_rectangle([(ancho - w) / 2 - 22, alto - pie + 28, (ancho + w) / 2 + 22, alto - 28], radius=26, fill=(0, 0, 0, 150))
    d.text(((ancho - w) / 2, alto - pie + 36), t, font=fc, fill=(255, 255, 255, 235))
    return im, banda, pie


def editar_foto(origen, destino, rotulo, credito):
    from PIL import ImageFilter
    W, H = 1080, 1350
    im = abrir_foto(origen)
    capa_im, banda, pie = capa(W, H, rotulo, credito)
    # Fondo: la propia foto ampliada, desenfocada y oscurecida.
    esc = max(W / im.width, H / im.height)
    fondo = im.resize((max(W, round(im.width * esc)), max(H, round(im.height * esc))))
    fondo = fondo.crop(((fondo.width - W) // 2, (fondo.height - H) // 2, (fondo.width - W) // 2 + W, (fondo.height - H) // 2 + H))
    fondo = fondo.filter(ImageFilter.GaussianBlur(28)).point(lambda v: int(v * 0.8))
    zona = H - banda - pie
    esc = min((W - 60) / im.width, (zona - 20) / im.height)
    frente = im.resize((max(1, round(im.width * esc)), max(1, round(im.height * esc))))
    fondo.paste(frente, ((W - frente.width) // 2, banda + (zona - frente.height) // 2))
    fondo = fondo.convert('RGBA')
    fondo.alpha_composite(capa_im)
    fondo.convert('RGB').save(destino, 'JPEG', quality=92, optimize=True)  # sin EXIF
    return {'ancho': W, 'alto': H}


def editar_video(origen, destino, rotulo, credito, info_video):
    W, H = 1080, 1920
    capa_im, banda, pie = capa(W, H, rotulo, credito)
    zona = H - banda - pie
    with tempfile.TemporaryDirectory() as tmp:
        png = Path(tmp) / 'capa.png'
        capa_im.save(png)
        filtro = (f'[0:v]scale={W}:{H}:force_original_aspect_ratio=increase,crop={W}:{H},boxblur=24:2,eq=brightness=-0.12[fondo];'
                  f'[0:v]scale={W}:{zona - 20}:force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2[frente];'
                  f'[fondo][frente]overlay=x=(W-w)/2:y={banda}+({zona}-h)/2[v1];'
                  f'[v1][1:v]overlay=0:0,fps=30,format=yuv420p[v]')
        cmd = ['ffmpeg', '-nostdin', '-hide_banner', '-loglevel', 'error', '-y',
               '-protocol_whitelist', 'file', '-i', str(origen), '-i', str(png),
               '-filter_complex', filtro, '-map', '[v]']
        if info_video['audio']:
            cmd += ['-map', '0:a:0', '-c:a', 'aac', '-b:a', '128k', '-ar', '44100']
        cmd += ['-t', str(MAX_SEGUNDOS), '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-profile:v', 'high',
                '-map_metadata', '-1', '-map_chapters', '-1', '-movflags', '+faststart', str(destino)]
        r = subprocess.run(cmd, capture_output=True, text=True, encoding='utf-8', errors='replace')
    if r.returncode != 0:
        sys.exit(f'ffmpeg falló: {limpio(r.stderr, 400)}')
    return {'ancho': W, 'alto': H, 'duracion_s': round(min(info_video['duracion'], MAX_SEGUNDOS), 1)}


# ------------------------------------------------------------ borradores
def leer_borradores():
    out = []
    for p in sorted(BORRADORES.glob('*.json')):
        try:
            out.append(json.loads(p.read_text(encoding='utf-8')))
        except ValueError:
            pass
    return out


def sha256(ruta):
    h = hashlib.sha256()
    with open(ruta, 'rb') as f:
        for trozo in iter(lambda: f.read(1 << 20), b''):
            h.update(trozo)
    return h.hexdigest()


def redactar_pie(idea, autor, plataforma, url, tema):
    quien = f'@{autor} en {plataforma}' if autor else '[AUTOR]'
    etiquetas = ' '.join(dict.fromkeys(['#memes', '#humor', HASHTAGS.get(tema, '#humor')]))
    return f'{idea}\n\n📌 Original de {quien}: {url}\n\n{etiquetas}'


# ------------------------------------------------------------ memes propios, tal cual
CARPETA_MEMES = Path(os.environ.get('MEMES_CARPETA') or Path.home() / 'Downloads' / 'memes')
RATIO_MIN, RATIO_MAX = 0.8, 1.91  # proporciones (ancho / alto) que acepta el feed para fotos


def foto_tal_cual(origen, destino):
    """JPEG con los mismos píxeles; bandas blancas solo si la proporción no cabe en el feed. Devuelve medidas y avisos."""
    from PIL import Image
    im = abrir_foto_rgba(origen)
    avisos = []
    w, h = im.size
    if w / h > RATIO_MAX:
        nh = round(w / RATIO_MAX)
        avisos.append(f'proporción {w}x{h} demasiado apaisada para el feed: bandas blancas arriba y abajo')
        lienzo = Image.new('RGB', (w, nh), 'white'); lienzo.paste(im, (0, (nh - h) // 2)); im = lienzo
    elif w / h < RATIO_MIN:
        nw = round(h * RATIO_MIN)
        avisos.append(f'proporción {w}x{h} demasiado alta para el feed: bandas blancas a los lados')
        lienzo = Image.new('RGB', (nw, h), 'white'); lienzo.paste(im, ((nw - w) // 2, 0)); im = lienzo
    if im.width < 320:
        avisos.append(f'solo mide {im.width} px de ancho; Instagram pide 320 como mínimo y se ha ampliado sin cambiar la proporción')
        im = im.resize((320, round(im.height * 320 / im.width)), Image.LANCZOS)
    elif im.width < 1080:
        avisos.append(f'mide {im.width}x{im.height}: Instagram lo enseña a 1080 de ancho, así que se verá algo borroso')
    im.save(destino, 'JPEG', quality=95, optimize=True)  # sin EXIF ni XMP
    return {'ancho': im.width, 'alto': im.height}, avisos


def abrir_foto_rgba(ruta):
    """Como abrir_foto, pero las transparencias quedan sobre blanco (no sobre negro)."""
    from PIL import Image
    Image.MAX_IMAGE_PIXELS = 50_000_000
    try:
        with Image.open(ruta) as im:
            im.verify()
        im = Image.open(ruta)
        im.load()
    except Exception as e:
        sys.exit(f'La foto no se puede leer: {limpio(str(e), 200)}')
    if im.mode in ('RGBA', 'LA', 'P'):
        im = im.convert('RGBA')
        fondo = Image.new('RGB', im.size, 'white')
        fondo.paste(im, mask=im.getchannel('A'))
        return fondo
    return im.convert('RGB')


def video_tal_cual(origen, destino):
    datos = sondear_video(origen)
    if datos['duracion'] and datos['duracion'] < 3:
        sys.exit(f'{origen.name}: dura menos de 3 s y Instagram no lo acepta como reel.')
    if origen.suffix.lower() == '.mp4':
        shutil.copyfile(origen, destino)
    else:  # otro contenedor: se recodifica con el mismo tamaño
        r = subprocess.run(['ffmpeg', '-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-protocol_whitelist', 'file',
                            '-i', str(origen), '-c:v', 'libx264', '-crf', '18', '-pix_fmt', 'yuv420p', '-c:a', 'aac',
                            '-movflags', '+faststart', '-map_metadata', '-1', str(destino)], capture_output=True, text=True,
                           encoding='utf-8', errors='replace')
        if r.returncode != 0:
            sys.exit(f'ffmpeg falló: {limpio(r.stderr, 400)}')
    return {'ancho': datos['ancho'], 'alto': datos['alto'], 'duracion_s': round(datos['duracion'], 1)}, []


def main_carpeta():
    ap = argparse.ArgumentParser(prog='borrador.py carpeta', description='Borradores tal cual desde la carpeta de memes (no publica nada).')
    ap.add_argument('--dir', default=str(CARPETA_MEMES), help='carpeta de los memes')
    ap.add_argument('--pie', default='', help='texto del pie (se añaden las etiquetas)')
    ap.add_argument('--hora', help='hora para el primero, «AAAA-MM-DD HH:MM» (Madrid); los demás, la propuesta')
    a = ap.parse_args(sys.argv[2:])
    carpeta = Path(a.dir)
    if not carpeta.is_dir():
        sys.exit(f'No existe la carpeta {carpeta}')
    hechos = {b.get('fuente', {}).get('sha256_origen') for b in leer_borradores()}
    nuevos = [p for p in sorted(carpeta.iterdir(), key=lambda p: p.stat().st_mtime)
              if p.is_file() and not p.is_symlink() and p.suffix.lower() in EXT_VIDEO | EXT_FOTO and sha256(p) not in hechos]
    if not nuevos:
        print(f'No hay memes nuevos en {carpeta}.')
        return
    BORRADORES.mkdir(exist_ok=True)
    pie_txt = limpio(a.pie, 2000)
    for i, origen in enumerate(nuevos):
        creado = ahora_madrid()
        bid = f'{creado:%Y%m%d-%H%M%S}-propio{i + 1}'
        es_video = origen.suffix.lower() in EXT_VIDEO
        destino = BORRADORES / f'{bid}.{"mp4" if es_video else "jpg"}'
        medidas, avisos = (video_tal_cual if es_video else foto_tal_cual)(origen, destino)
        tema = instagram.tema_de(f'{pie_txt} {origen.stem}')
        etiquetas = ' '.join(dict.fromkeys(['#memes', '#humor', HASHTAGS.get(tema, '#humor')]))
        if a.hora and i == 0:
            hora, motivo = datetime.strptime(a.hora, '%Y-%m-%d %H:%M'), 'elegida a mano'
        else:
            hora, motivo = proponer_hora(bid)
        b = {
            'id': bid, 'estado': 'pendiente', 'origen': 'propio', 'creado': madrid_iso(creado.replace(microsecond=0)),
            'tipo': 'reel' if es_video else 'foto', 'archivo': destino.name, 'sha256': sha256(destino), **medidas,
            'fuente': {'carpeta': str(carpeta), 'archivo': origen.name, 'sha256_origen': sha256(origen), 'autor': 'propio', 'plataforma': 'propio'},
            'idea': pie_txt or origen.stem, 'rotulo': '', 'tema': tema, 'edicion': ['tal cual (meme propio)'],
            'pie': f'{pie_txt}\n\n{etiquetas}' if pie_txt else etiquetas,
            'hora_propuesta': hora.strftime('%Y-%m-%d %H:%M'), 'hora_iso': madrid_iso(hora), 'motivo_hora': motivo, 'avisos': avisos,
        }
        (BORRADORES / f'{bid}.json').write_text(json.dumps(b, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
        print(f'\nBorrador {bid} ({b["tipo"]}, tal cual) de {origen.name}')
        print(f'  archivo: borradores/{destino.name} ({medidas["ancho"]}x{medidas["alto"]})')
        print(f'  hora:    {b["hora_propuesta"]} ({motivo})')
        print('  pie:\n    ' + b['pie'].replace('\n', '\n    '))
        for x in avisos:
            print('  AVISO:', x)
        print(f'  Si te vale, di «sí» a este borrador: python scripts/publicar.py {bid} --si')
        time.sleep(1)  # identificadores distintos


def main():
    ap = argparse.ArgumentParser(description='Crea un borrador editado para Instagram (no publica nada).')
    ap.add_argument('url', help='enlace de X, Instagram o TikTok')
    ap.add_argument('idea', help='la idea del chiste (va en el rótulo y en el pie)')
    ap.add_argument('--rotulo', help='texto del rótulo si no es la idea tal cual')
    ap.add_argument('--autor', help='usuario del autor original, sin @, si no sale solo')
    ap.add_argument('--archivo', help='usar este archivo en vez de descargarlo con yt-dlp')
    ap.add_argument('--hora', help='hora en vez de la propuesta, «AAAA-MM-DD HH:MM» (Madrid)')
    a = ap.parse_args()

    plataforma = plataforma_de(a.url)
    idea = limpio(a.idea, 600)
    rotulo = limpio(a.rotulo or a.idea, 140)
    if not idea:
        sys.exit('Falta la idea del chiste.')
    if a.autor and not HANDLE.match(a.autor.lstrip('@')):
        sys.exit('--autor: solo letras, números, punto y guion bajo.')

    creado = ahora_madrid()
    bid = f'{creado:%Y%m%d-%H%M%S}-{plataforma.lower()}'
    carpeta = DESCARGAS / bid
    carpeta.mkdir(parents=True, exist_ok=False)
    if a.archivo:
        orig = Path(a.archivo)
        if not orig.is_file() or orig.suffix.lower() not in EXT_VIDEO | EXT_FOTO:
            sys.exit('--archivo tiene que ser un vídeo (mp4, mov, webm, mkv) o una foto (jpg, png, webp).')
        shutil.copyfile(orig, carpeta / ('media' + orig.suffix.lower()))
    else:
        print(f'Descargando de {plataforma}…')
        descargar(a.url, carpeta)
    info = leer_info(carpeta)
    medio = elegir_medio(carpeta)

    autor = (a.autor or '').lstrip('@') or autor_de_url(a.url, plataforma) or autor_de_info(info, plataforma)
    tema = instagram.tema_de(f'{idea} {limpio(info.get("title"))} {limpio(info.get("description"), 500)}')
    credito = f'vía @{autor} · {plataforma}' if autor else f'vía {plataforma}'

    BORRADORES.mkdir(exist_ok=True)
    if medio.suffix.lower() in EXT_VIDEO:
        datos_video = sondear_video(medio)
        if datos_video['duracion'] and datos_video['duracion'] < 3:
            sys.exit('El vídeo dura menos de 3 s; Instagram no lo acepta como reel.')
        destino = BORRADORES / f'{bid}.mp4'
        print('Editando el vídeo con ffmpeg…')
        medidas = editar_video(medio, destino, rotulo, credito, datos_video)
        tipo = 'reel'
    else:
        destino = BORRADORES / f'{bid}.jpg'
        medidas = editar_foto(medio, destino, rotulo, credito)
        tipo = 'foto'

    if a.hora:
        hora, motivo = datetime.strptime(a.hora, '%Y-%m-%d %H:%M'), 'elegida a mano'
    else:
        hora, motivo = proponer_hora(bid)
    avisos = [] if autor else ['No se ha encontrado el autor: vuelve a crearlo con --autor usuario. Sin autor no se publica.']
    borrador = {
        'id': bid, 'estado': 'pendiente', 'creado': madrid_iso(creado.replace(microsecond=0)),
        'tipo': tipo, 'archivo': destino.name, 'sha256': sha256(destino), **medidas,
        'fuente': {'url': a.url, 'plataforma': plataforma, 'autor': autor, 'titulo': limpio(info.get('title'), 200)},
        'idea': idea, 'rotulo': rotulo, 'tema': tema,
        'edicion': ['rótulo propio arriba', 'montaje vertical con fondo desenfocado', 'crédito al autor', 'sin metadatos'],
        'pie': redactar_pie(idea, autor, plataforma, a.url, tema),
        'hora_propuesta': hora.strftime('%Y-%m-%d %H:%M'), 'hora_iso': madrid_iso(hora), 'motivo_hora': motivo,
        'avisos': avisos,
    }
    (BORRADORES / f'{bid}.json').write_text(json.dumps(borrador, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')

    print(f'\nBorrador {bid} ({tipo})')
    print(f'  archivo: borradores/{destino.name}')
    print(f'  hora:    {borrador["hora_propuesta"]} ({motivo})')
    print('  pie:\n    ' + borrador['pie'].replace('\n', '\n    '))
    for x in avisos:
        print('  AVISO:', x)
    print(f'\nNo se ha publicado nada. Si te vale, di «sí» a este borrador: python scripts/publicar.py {bid} --si')


if __name__ == '__main__':
    main_carpeta() if sys.argv[1:2] == ['carpeta'] else main()
