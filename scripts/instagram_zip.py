"""Importa el archivo «Descargar tu información» de Instagram (zip, formato JSON) a datos/instagram/.

  python scripts/instagram_zip.py ruta/al/instagram-....zip

Saca solo lo que va a Pulsos (repositorio público):
  - publicaciones del feed y reels: fecha, texto, tipo y sus estadísticas (past_instagram_insights)
  - historias: solo fecha y cifras, nunca el texto (pueden ser de mejores amigos)
  - historial_seguidores.csv: cuántos de tus seguidores actuales empezaron a seguirte cada día (sin nombres)
  - audiencia.json: edad, género, ciudades, países y el resumen de 90 días, si la API no lo ha rellenado ya
No toca mensajes, búsquedas, contactos, publicaciones archivadas ni nada más. El zip no se copia a ningún sitio.
"""
import csv
import json
import re
import sys
import zipfile
from collections import Counter
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import instagram as ig  # noqa: E402


def madrid(ts):
    """Hora de Madrid sin depender de tzdata: UTC+1, y UTC+2 del último domingo de marzo al último de octubre."""
    u = datetime.fromtimestamp(ts, timezone.utc)

    def ultimo_domingo(mes):
        d = datetime(u.year, mes, 31, 1, tzinfo=timezone.utc)
        return d - timedelta(days=(d.weekday() + 1) % 7)
    verano = ultimo_domingo(3) <= u < ultimo_domingo(10)
    return (u + timedelta(hours=2 if verano else 1)).replace(tzinfo=None)


def texto(s):
    # Instagram guarda el UTF-8 como si fuera latin-1 («Ã©» en vez de «é»).
    try:
        return s.encode('latin-1').decode('utf-8')
    except (UnicodeEncodeError, UnicodeDecodeError):
        return s


def num(v):
    v = (v or '').replace(',', '').strip()
    return v if re.fullmatch(r'-?\d+', v) else ''


def media_id(uri):
    m = re.search(r'(\d{10,})\.\w+$', uri or '')
    return m.group(1) if m else ''


def leer(z, nombre, clave=None):
    try:
        d = json.load(z.open(nombre))
    except KeyError:
        return []
    return d.get(clave, []) if clave else d


def importar(ruta):
    z = zipfile.ZipFile(ruta)
    base = 'your_instagram_activity/media/'
    ins = 'logged_information/past_instagram_insights/'

    # Estadísticas por publicación, por id del medio (sale del nombre del archivo) y por fecha.
    stats = {}
    for nombre, clave in (('posts.json', 'organic_insights_posts'), ('reels.json', 'organic_insights_reels'), ('stories.json', 'organic_insights_stories')):
        for e in leer(z, ins + nombre, clave):
            m = e.get('media_map_data', {}).get('Media thumbnail', {})
            s = {k: v.get('value', '') for k, v in e.get('string_map_data', {}).items()}
            ts = next((v.get('timestamp') for k, v in e.get('string_map_data', {}).items() if 'timestamp' in k.lower() and v.get('timestamp')), m.get('creation_timestamp'))
            for k in (media_id(m.get('uri')), f't{ts}'):
                if k and k != 'tNone':
                    stats[k] = s

    def cifras(mid, ts):
        s = stats.get(mid) or stats.get(f't{ts}') or {}
        return dict(
            visualizaciones=num(s.get('Impressions') or s.get('Instagram plays')),
            alcance=num(s.get('Accounts reached')),
            me_gusta=num(s.get('Likes') or s.get('Instagram likes')),
            comentarios=num(s.get('Comments') or s.get('Instagram comments')),
            compartidos=num(s.get('Shares') or s.get('Instagram shares')),
            guardados=num(s.get('Saves') or s.get('Instagram saves')),
            seguidores_ganados=num(s.get('Follows')),
            visitas_perfil=num(s.get('Profile visits')),
            duracion_s=num(s.get('Duration')),
        )

    filas = []
    # Feed: cada entrada puede tener varias fotos (carrusel).
    for e in leer(z, base + 'posts_1.json'):
        medios = e.get('media', [])
        if not medios:
            continue
        ts = e.get('creation_timestamp') or medios[0].get('creation_timestamp')
        mid = media_id(medios[0].get('uri'))
        tipo = 'carrusel' if len(medios) > 1 else 'reel' if medios[0].get('uri', '').endswith('.mp4') else 'foto'
        t = texto(e.get('title') or medios[0].get('title') or '')
        filas.append(dict(id=mid or f'z{ts}', fecha=madrid(ts).strftime('%Y-%m-%d %H:%M'), tipo=tipo, tema=ig.tema_de(t), texto=t, **cifras(mid, ts)))
    for e in leer(z, base + 'reels.json', 'ig_reels_media'):
        for m in e.get('media', [])[:1]:
            ts, mid = m.get('creation_timestamp'), media_id(m.get('uri'))
            t = texto(m.get('title') or '')
            filas.append(dict(id=mid or f'z{ts}', fecha=madrid(ts).strftime('%Y-%m-%d %H:%M'), tipo='reel', tema=ig.tema_de(t), texto=t, **cifras(mid, ts)))
    for m in leer(z, base + 'stories.json', 'ig_stories'):
        ts, mid = m.get('creation_timestamp'), media_id(m.get('uri'))
        filas.append(dict(id=mid or f'z{ts}', fecha=madrid(ts).strftime('%Y-%m-%d %H:%M'), tipo='historia', tema='otros', texto='', **cifras(mid, ts)))
    total = ig.juntar(filas)
    con = sum(1 for f in filas if f['alcance'])
    print(f'{len(filas)} publicaciones del archivo ({con} con estadísticas); {total} en total en publicaciones.csv')

    # Seguidores actuales por día en que empezaron a seguirte (solo recuentos).
    dias = Counter()
    for e in leer(z, 'connections/followers_and_following/followers_1.json'):
        for s in e.get('string_list_data', []):
            if s.get('timestamp'):
                dias[madrid(s['timestamp']).strftime('%Y-%m-%d')] += 1
    if dias:
        ig.RAIZ.mkdir(parents=True, exist_ok=True)
        with (ig.RAIZ / 'historial_seguidores.csv').open('w', encoding='utf-8', newline='') as f:
            w = csv.writer(f, lineterminator='\n')
            w.writerow(['fecha', 'nuevos'])
            for d in sorted(dias):
                w.writerow([d, dias[d]])
        print(f'historial de seguidores: {sum(dias.values())} seguidores actuales, desde {min(dias)}')

    # Audiencia: porcentajes → recuentos aproximados; no pisa lo que haya traído la API.
    aud_zip = leer(z, ins + 'audience_insights.json', 'organic_insights_audience')
    if aud_zip:
        s = {k: v.get('value', '') for k, v in aud_zip[0].get('string_map_data', {}).items()}
        seg = int(num(s.get('Followers')) or 0)

        def reparto(v):
            out = {}
            for trozo in (v or '').split(','):
                m = re.match(r'\s*(.+?):\s*([\d.]+)%', trozo)
                if m:
                    out[texto(m.group(1))] = round(float(m.group(2)) * seg / 100) if seg else float(m.group(2))
            return out
        aud = ig.leer_json('audiencia.json', {}) or {}
        nombres_pais = {'Spain': 'España', 'Mexico': 'México', 'United States': 'Estados Unidos', 'Peru': 'Perú', 'Brazil': 'Brasil', 'France': 'Francia', 'Italy': 'Italia', 'Germany': 'Alemania', 'United Kingdom': 'Reino Unido'}
        aud.setdefault('edad', reparto(s.get('Follower percentage by age for all genders')))
        aud.setdefault('ciudades', reparto(s.get('Follower percentage by town/city')))
        aud.setdefault('paises', {nombres_pais.get(k, k): v for k, v in reparto(s.get('Follower percentage by country')).items()})
        if 'genero' not in aud:
            pm = float((s.get('Total follower percentage for men') or '0').rstrip('%'))
            pf = float((s.get('Total follower percentage for women') or '0').rstrip('%'))
            aud['genero'] = {'M': round(pm * seg / 100), 'F': round(pf * seg / 100)}
        alc = leer(z, ins + 'profiles_reached.json', 'organic_insights_reach')
        a = {k: v.get('value', '') for k, v in alc[0].get('string_map_data', {}).items()} if alc else {}
        aud['resumen_90'] = {
            'periodo': s.get('Date range'), 'seguidores': seg, 'altas': int(num(s.get('Follows')) or 0), 'bajas': int(num(s.get('Unfollows')) or 0),
            'alcance': int(num(a.get('Accounts reached')) or 0) or None, 'no_seguidores': a.get('Non-followers'), 'visitas_perfil': int(num(a.get('Profile visits')) or 0) or None,
        }
        aud.setdefault('actualizado', datetime.now(timezone.utc).isoformat(timespec='seconds'))
        ig.escribir_json('audiencia.json', aud)
        print('audiencia: resumen de', s.get('Date range'))


if __name__ == '__main__':
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    importar(sys.argv[1])
