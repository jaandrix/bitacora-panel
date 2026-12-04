"""Base de datos de Instagram para Pulsos (datos/instagram/).

  python scripts/instagram.py sync              # API de Instagram (variable IG_TOKEN); lo usa la acción instagram.yml
  python scripts/instagram.py sync --dias 30    # rehace las cifras diarias de la cuenta de los últimos 30 días
  python scripts/instagram.py sync --completo   # vuelve a pedir las métricas de todas las publicaciones, también las viejas
  python scripts/instagram.py seguir           # cifras de las publicaciones de menos de 48 h
  python scripts/instagram.py vigia            # seguir y, si han pasado 6 h, sync (lo llama en bucle instagram-directo.yml)
  python scripts/instagram.py importar meta.csv # junta el CSV que exporta Meta Business Suite

Archivos:
  publicaciones.csv  una fila por publicación (las columnas tema, original y notas son del usuario y no se pisan)
  cuenta.csv         una fila por día
  audiencia.json     edad, género, ciudades, países y seguidores en línea por día y hora (hora de Madrid)
  estado.json        última sincronización, caducidad del token y avisos

Usa la API de Instagram con inicio de sesión de Instagram (graph.instagram.com): cuenta profesional y permisos
instagram_business_basic e instagram_business_manage_insights. El token nunca se escribe en el repositorio.
Solo usa la biblioteca estándar.
"""
import csv
from collections import Counter
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

try:
    MADRID = ZoneInfo('Europe/Madrid')
except Exception:  # Windows sin el paquete tzdata: solo hace falta para sync (en GitHub Actions sí está)
    MADRID = None
API = 'https://graph.instagram.com/v23.0'
YO = 'me'  # en la API de Facebook (tokens EAA…) pasa a ser el id de la cuenta de Instagram
RAIZ = Path(__file__).resolve().parent.parent / 'datos' / 'instagram'
COLS = ['id', 'fecha', 'tipo', 'tema', 'original', 'texto', 'enlace', 'visualizaciones', 'alcance', 'me_gusta', 'comentarios',
        'compartidos', 'guardados', 'seguidores_ganados', 'visitas_perfil', 'tiempo_medio_s', 'duracion_s', 'notas']
DEL_USUARIO = ('tema', 'original', 'notas')
# Totales que solo pueden crecer: la API a veces devuelve 0 o menos en una consulta suelta, y eso no debe pisar lo guardado.
ACUMULADAS = ('visualizaciones', 'alcance', 'compartidos', 'guardados', 'seguidores_ganados', 'visitas_perfil')
COLS_CUENTA = ['fecha', 'seguidores', 'siguiendo', 'publicaciones', 'alcance', 'visualizaciones', 'interacciones',
               'cuentas_interaccion', 'visitas_perfil', 'toques_enlace', 'altas', 'bajas']

PALABRAS = {  # igual que igTemaDe en instagram.js
    'videojuegos': r'\b(gta|nintendo|switch|playstation|ps5|ps6|xbox|steam|fortnite|minecraft|valorant|lol|league|cod|call of duty|fifa|ea ?fc|pokemon|pokémon|zelda|mario|gamer|videojuego|juegazo|elden|roblox|twitch|streamer|game ?pass|ubisoft|rockstar)\b',
    'deportes': r'\b(f[uú]tbol|liga|laliga|champions|bar[cç]a|real madrid|atleti|mbapp[eé]|vin[ií]cius|lamine|messi|cristiano|f1|alonso|nadal|alcaraz|nba|mundial|eurocopa|selecci[oó]n)\b',
    'internacional': r'\b(trump|biden|eeuu|ee\.uu|usa|rusia|putin|ucrania|china|israel|gaza|ir[aá]n|corea|europa|ue|otan|macron|milei|maduro|venezuela|onu)\b',
    'nacional': r'\b(espa[ñn]a|gobierno|s[aá]nchez|feij[oó]o|abascal|ayuso|psoe|pp|vox|sumar|podemos|congreso|moncloa|rey|felipe|catalu[ñn]a|dana|renfe|hacienda|alquiler)\b',
    'famosos': r'\b(famos[oa]|cantante|actor|actriz|influencer|ibai|rosal[ií]a|shakira|bad bunny|quevedo|aitana|taylor|kardashian|drake|kanye|ye|bizarrap|operaci[oó]n triunfo|ot|gran hermano|supervivientes|broncano|la revuelta|el hormiguero|tiktoker|youtuber|famoseo)\b',
}


def tema_de(texto):
    for k, r in PALABRAS.items():
        if re.search(r, texto or '', re.I):
            return k
    return 'actualidad' if re.search(r'\b(hoy|[uú]ltima hora|noticia|breaking)\b', texto or '', re.I) else 'otros'


# ------------------------------------------------------------ archivos
def leer_csv(nombre):
    p = RAIZ / nombre
    if not p.exists():
        return []
    with p.open(encoding='utf-8-sig', newline='') as f:
        return list(csv.DictReader(f))


def escribir_csv(nombre, filas, cols):
    RAIZ.mkdir(parents=True, exist_ok=True)
    with (RAIZ / nombre).open('w', encoding='utf-8', newline='') as f:
        w = csv.DictWriter(f, fieldnames=cols, extrasaction='ignore', lineterminator='\n')
        w.writeheader()
        for fila in filas:
            w.writerow({c: '' if fila.get(c) is None else fila.get(c) for c in cols})


def leer_json(nombre, defecto=None):
    p = RAIZ / nombre
    return json.loads(p.read_text(encoding='utf-8')) if p.exists() else defecto


def escribir_json(nombre, datos):
    RAIZ.mkdir(parents=True, exist_ok=True)
    (RAIZ / nombre).write_text(json.dumps(datos, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')


def juntar(nuevas):
    """Mezcla publicaciones nuevas con las guardadas: las métricas se actualizan, lo del usuario se conserva."""
    viejas = leer_csv('publicaciones.csv')
    por_id = {v['id']: v for v in viejas if v.get('id')}
    por_enlace = {v['enlace']: v for v in viejas if v.get('enlace')}
    # Respaldo por fecha y hora (al minuto): el archivo de Instagram y la API no dan el mismo id a los carruseles.
    clave_fecha = lambda x: (x.get('fecha'), x.get('tipo') == 'historia')
    cuenta_fechas = Counter(clave_fecha(v) for v in viejas)
    por_fecha = {clave_fecha(v): v for v in viejas if cuenta_fechas[clave_fecha(v)] == 1}
    for n in nuevas:
        v = por_id.get(n['id']) or por_enlace.get(n.get('enlace')) or por_fecha.get(clave_fecha(n))
        if v:
            if n.get('tipo') == 'historia' or v.get('tipo') == 'historia':
                v['texto'] = ''
            for c in COLS:
                if c in DEL_USUARIO and v.get(c):
                    continue
                if c in ('id', 'tipo', 'enlace') and v.get(c):
                    continue  # el id, el tipo y el enlace de la API mandan
                if n.get(c) not in (None, ''):
                    if c in ACUMULADAS and str(v.get(c) or '').lstrip('-').isdigit() and str(n[c]).lstrip('-').isdigit():
                        v[c] = max(int(v[c]), int(n[c]))
                    else:
                        v[c] = n[c]
        else:
            fila = {c: n.get(c, '') for c in COLS}
            por_id[fila['id']] = fila
            if fila.get('enlace'):
                por_enlace[fila['enlace']] = fila
    todas = list({id(v): v for v in list(por_id.values()) + viejas}.values())
    todas.sort(key=lambda x: x.get('fecha') or '')
    escribir_csv('publicaciones.csv', todas, COLS)
    return len(todas)


# ------------------------------------------------------------ API
class ErrorAPI(Exception):
    pass


def api(ruta, **params):
    params['access_token'] = os.environ['IG_TOKEN']
    url = ruta if ruta.startswith('http') else f'{API}/{ruta}?{urllib.parse.urlencode(params)}'
    try:
        with urllib.request.urlopen(url, timeout=40) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        try:
            err = json.load(e).get('error', {})
            # Código, subcódigo y tipo: sin ellos no se sabe por qué Meta rechaza (permiso, bloqueo, token caducado…).
            extra = ', '.join(f'{k} {err[k]}' for k in ('code', 'error_subcode', 'type') if err.get(k) is not None)
            msg = err.get('message', str(e)) + (f' ({extra}; HTTP {e.code})' if extra else f' (HTTP {e.code})')
        except Exception:
            msg = str(e)
        raise ErrorAPI(msg) from None


def conectar():
    """Elige la API según el token: IGAA… → graph.instagram.com con /me; EAA… (inicio de sesión unificado,
    usuario del sistema) → graph.facebook.com con el id de la cuenta de Instagram."""
    global API, YO
    if not os.environ['IG_TOKEN'].startswith('EAA'):
        return api('me', fields='user_id,username,followers_count,follows_count,media_count')
    API = 'https://graph.facebook.com/v23.0'
    campos = 'id,username,followers_count,follows_count,media_count'
    ig = os.environ.get('IG_USER_ID', '').strip()
    if not ig:
        intentos = []
        for ruta, params, sacar in (
            # Con el inicio de sesión unificado, «me» puede ser la propia cuenta de Instagram.
            ('me', dict(fields='id,username,followers_count'), lambda r: [r['id']] if 'followers_count' in r or 'username' in r else []),
            ('me/accounts', dict(fields='instagram_business_account{id}'), lambda r: [p['instagram_business_account']['id'] for p in r.get('data', []) if p.get('instagram_business_account')]),
            ('me', dict(fields='instagram_business_account{id}'), lambda r: [r['instagram_business_account']['id']] if r.get('instagram_business_account') else []),
            ('me/businesses', dict(fields='owned_instagram_accounts{id},instagram_business_accounts{id}'), lambda r: [a['id'] for b in r.get('data', []) for k in ('owned_instagram_accounts', 'instagram_business_accounts') for a in b.get(k, {}).get('data', [])]),
        ):
            try:
                ids = sacar(api(ruta, **params))
                if ids:
                    ig = ids[0]
                    break
            except ErrorAPI as e:
                intentos.append(f'{ruta}: {e}')
        if not ig:
            sys.exit('No encuentro la cuenta de Instagram del token. Añade el secreto IG_USER_ID con el id de la cuenta '
                     '(sale en Meta, paso «Genera identificadores de acceso», junto a la cuenta).' + ''.join(chr(10) + '  ' + i for i in intentos))
    YO = ig
    return api(ig, fields=campos)


def paginas(ruta, **params):
    datos = api(ruta, **params)
    while True:
        yield from datos.get('data', [])
        sig = datos.get('paging', {}).get('next')
        if not sig:
            return
        with urllib.request.urlopen(sig, timeout=40) as r:
            datos = json.load(r)


def insights(media_id, metricas):
    """Pide métricas y, si alguna no vale para ese tipo de publicación, prueba con menos."""
    pedir = list(metricas)
    while pedir:
        try:
            res = api(f'{media_id}/insights', metric=','.join(pedir))
            return {m['name']: (m.get('values') or [{}])[0].get('value', m.get('total_value', {}).get('value')) for m in res.get('data', [])}
        except ErrorAPI as e:
            malas = [m for m in pedir if m in str(e)]
            if not malas:
                # Sin pista de cuál falla: quita la última opcional.
                malas = [pedir[-1]]
            pedir = [m for m in pedir if m not in malas]
    return {}


def a_madrid(ts):
    return datetime.strptime(ts, '%Y-%m-%dT%H:%M:%S%z').astimezone(MADRID)


FEED = ['reach', 'views', 'likes', 'comments', 'shares', 'saved', 'follows', 'profile_visits', 'total_interactions']
REEL = ['reach', 'views', 'likes', 'comments', 'shares', 'saved', 'ig_reels_avg_watch_time', 'total_interactions']
HIST = ['reach', 'views', 'replies', 'shares', 'follows', 'profile_visits', 'navigation']


def fila_publicacion(m, ins, tipo):
    f = a_madrid(m['timestamp'])
    # Historias: solo cifras, nunca el texto (pueden ser de mejores amigos y el repositorio es público).
    texto = '' if tipo == 'historia' else (m.get('caption') or '').replace('\r', ' ').strip()
    return {
        'id': m['id'], 'fecha': f.strftime('%Y-%m-%d %H:%M'), 'tipo': tipo, 'tema': tema_de(texto), 'texto': texto,
        'enlace': m.get('permalink', ''), 'visualizaciones': ins.get('views'), 'alcance': ins.get('reach'),
        'me_gusta': ins.get('likes', m.get('like_count')), 'comentarios': ins.get('comments', m.get('comments_count')),
        'compartidos': ins.get('shares'), 'guardados': ins.get('saved'), 'seguidores_ganados': ins.get('follows'),
        'visitas_perfil': ins.get('profile_visits'),
        'tiempo_medio_s': round(ins['ig_reels_avg_watch_time'] / 1000, 1) if ins.get('ig_reels_avg_watch_time') else None,
    }


def sync(dias, completo=False):
    if MADRID is None:
        sys.exit('Falta la zona horaria de Madrid: pip install tzdata')
    avisos = []
    # Ya guardadas (por id o por enlace: el archivo de Instagram y la API no siempre dan el mismo id). Las de más de
    # 30 días solo se piden la primera vez: muchas antiguas (de antes de la cuenta profesional) no tienen estadísticas,
    # y pedirlas en cada sincronización costaba cientos de llamadas.
    guardadas = {k for v in leer_csv('publicaciones.csv') for k in (v.get('id'), v.get('enlace')) if k}
    limite = datetime.now(timezone.utc) - timedelta(days=30)
    yo = conectar()
    hoy = datetime.now(MADRID).date()

    # Publicaciones del feed, todas, con sus métricas.
    nuevas = []
    campos = 'id,caption,media_type,media_product_type,timestamp,permalink,like_count,comments_count'
    for m in paginas(f'{YO}/media', fields=campos, limit=50):
        tipo = 'reel' if m.get('media_product_type') == 'REELS' else 'carrusel' if m.get('media_type') == 'CAROUSEL_ALBUM' else 'reel' if m.get('media_type') == 'VIDEO' else 'foto'
        # Las de más de 30 días ya casi no cambian: sus métricas se piden una vez (o con --completo).
        reciente = datetime.strptime(m['timestamp'], '%Y-%m-%dT%H:%M:%S%z') > limite
        ya = m['id'] in guardadas or m.get('permalink') in guardadas
        ins = insights(m['id'], REEL if tipo == 'reel' else FEED) if completo or reciente or not ya else {}
        nuevas.append(fila_publicacion(m, ins, tipo))
    # Historias: la API solo da las de las últimas 24 h.
    try:
        for m in paginas(f'{YO}/stories', fields='id,caption,media_type,timestamp,permalink'):
            nuevas.append(fila_publicacion(m, insights(m['id'], HIST), 'historia'))
    except ErrorAPI as e:
        avisos.append(f'historias: {e}')
    total = juntar(nuevas)

    # Cifras de la cuenta por día.
    cuenta = {c['fecha']: c for c in leer_csv('cuenta.csv')}
    hoy_s = hoy.isoformat()
    cuenta.setdefault(hoy_s, {'fecha': hoy_s}).update(
        seguidores=yo.get('followers_count'), siguiendo=yo.get('follows_count'), publicaciones=yo.get('media_count'))
    for d in range(1, dias + 1):
        dia = hoy - timedelta(days=d)
        ini = datetime(dia.year, dia.month, dia.day, tzinfo=MADRID)
        rango = dict(period='day', metric_type='total_value', since=int(ini.timestamp()), until=int((ini + timedelta(days=1)).timestamp()))
        fila = cuenta.setdefault(dia.isoformat(), {'fecha': dia.isoformat()})
        try:
            res = api(f'{YO}/insights', metric='reach,views,total_interactions,accounts_engaged,profile_links_taps', **rango)
            v = {m['name']: m.get('total_value', {}).get('value') for m in res.get('data', [])}
            fila.update(alcance=v.get('reach'), visualizaciones=v.get('views'), interacciones=v.get('total_interactions'),
                        cuentas_interaccion=v.get('accounts_engaged'), toques_enlace=v.get('profile_links_taps'))
        except ErrorAPI as e:
            avisos.append(f'cuenta {dia}: {e}')
            break
        try:
            res = api(f'{YO}/insights', metric='follows_and_unfollows', breakdown='follow_type', **rango)
            for m in res.get('data', []):
                for b in m.get('total_value', {}).get('breakdowns', []):
                    for r in b.get('results', []):
                        clave = 'altas' if r['dimension_values'][0] == 'FOLLOWER' else 'bajas'
                        fila[clave] = r.get('value')
        except ErrorAPI as e:
            if d == 1:
                avisos.append(f'altas y bajas: {e}')
        try:
            res = api(f'{YO}/insights', metric='profile_views', **rango)
            fila['visitas_perfil'] = next((m.get('total_value', {}).get('value') for m in res.get('data', [])), None)
        except ErrorAPI:
            pass
    escribir_csv('cuenta.csv', sorted(cuenta.values(), key=lambda x: x['fecha']), COLS_CUENTA)

    # Audiencia (necesita 100 seguidores o más).
    aud = leer_json('audiencia.json', {}) or {}
    for nombre, metrica in (('edad', 'age'), ('genero', 'gender'), ('ciudades', 'city'), ('paises', 'country')):
        try:
            res = api(f'{YO}/insights', metric='follower_demographics', period='lifetime', metric_type='total_value', breakdown=metrica, timeframe='this_month')
            out = {}
            for m in res.get('data', []):
                for b in m.get('total_value', {}).get('breakdowns', []):
                    for r in b.get('results', []):
                        out[r['dimension_values'][0]] = r.get('value')
            if out:
                aud[nombre] = out
        except ErrorAPI as e:
            avisos.append(f'audiencia ({nombre}): {e}')
            break
    try:
        res = api(f'{YO}/insights', metric='engaged_audience_demographics', period='lifetime', metric_type='total_value', breakdown='age', timeframe='this_month')
        out = {r['dimension_values'][0]: r.get('value') for m in res.get('data', []) for b in m.get('total_value', {}).get('breakdowns', []) for r in b.get('results', [])}
        if out:
            aud['interaccion_edad'] = out
    except ErrorAPI:
        pass
    try:
        # Seguidores en línea: por cada día, un valor por hora UTC. Se pasa a una matriz 7 x 24 en hora de Madrid.
        res = api(f'{YO}/insights', metric='online_followers', period='lifetime')
        sumas = [[0] * 24 for _ in range(7)]
        cuentas = [[0] * 24 for _ in range(7)]
        for m in res.get('data', []):
            for v in m.get('values', []):
                fin = datetime.strptime(v['end_time'], '%Y-%m-%dT%H:%M:%S%z')
                base = (fin - timedelta(days=1)).replace(hour=0, minute=0, second=0)
                for h, n in (v.get('value') or {}).items():
                    t = (base + timedelta(hours=int(h))).astimezone(MADRID)
                    sumas[t.weekday()][t.hour] += n or 0
                    cuentas[t.weekday()][t.hour] += 1
        if any(any(f) for f in cuentas):
            aud['activos'] = [[round(sumas[d][h] / cuentas[d][h]) if cuentas[d][h] else 0 for h in range(24)] for d in range(7)]
    except ErrorAPI as e:
        avisos.append(f'seguidores en línea: {e}')
    if aud:
        aud['actualizado'] = datetime.now(timezone.utc).isoformat(timespec='seconds')
        escribir_json('audiencia.json', aud)

    # Token: se renueva (dura 60 días desde la renovación). Si cambia, se deja para que la acción guarde el secreto.
    estado = leer_json('estado.json', {}) or {}
    try:
        if os.environ['IG_TOKEN'].startswith('EAA'):
            raise StopIteration  # token de usuario del sistema: no caduca, no se renueva
        r = api('https://graph.instagram.com/refresh_access_token?' + urllib.parse.urlencode({'grant_type': 'ig_refresh_token', 'access_token': os.environ['IG_TOKEN']}))
        if r.get('expires_in'):
            estado['token_caduca'] = (datetime.now(timezone.utc) + timedelta(seconds=r['expires_in'])).isoformat(timespec='seconds')
        if r.get('access_token') and r['access_token'] != os.environ['IG_TOKEN'] and os.environ.get('NUEVO_TOKEN_EN'):
            Path(os.environ['NUEVO_TOKEN_EN']).write_text(r['access_token'], encoding='utf-8')
    except StopIteration:
        estado.pop('token_caduca', None)
    except ErrorAPI as e:
        avisos.append(f'renovar token: {e}')
    estado.update(cuenta=yo.get('username'), ultima_sync=datetime.now(timezone.utc).isoformat(timespec='seconds'), publicaciones=total, avisos=avisos[:10])
    escribir_json('estado.json', estado)
    print(f'@{yo.get("username")}: {total} publicaciones, {len(avisos)} avisos')
    for a in avisos:
        print(' -', a)


# ------------------------------------------------------------ seguimiento de las primeras horas
COLS_EVOL = ['id', 'fecha', 'minutos', 'visualizaciones', 'alcance', 'me_gusta', 'comentarios', 'compartidos', 'guardados', 'seguidores_ganados', 'visitas_perfil', 'seguidores_cuenta']


def cada_cuanto(minutos):
    """Minutos entre fotos según la edad de la publicación: 10 las 3 primeras horas, 60 hasta las 24 y 180 hasta las 48."""
    return 10 if minutos < 180 else 60 if minutos < 1440 else 180 if minutos < 2880 else None


def seguir():
    """Apunta en evolucion.csv las cifras de las publicaciones de menos de 48 h, cuando les toca."""
    if MADRID is None:
        sys.exit('Falta la zona horaria de Madrid: pip install tzdata')
    yo = conectar()
    ahora = datetime.now(timezone.utc)
    evol = leer_csv('evolucion.csv')
    ultima = {}
    for e in evol:
        ultima[e['id']] = max(ultima.get(e['id'], -1), int(e['minutos']))
    nuevas, fotos = [], 0
    campos = 'id,caption,media_type,media_product_type,timestamp,permalink,like_count,comments_count'
    for m in api(f'{YO}/media', fields=campos, limit=10).get('data', []):
        publicada = datetime.strptime(m['timestamp'], '%Y-%m-%dT%H:%M:%S%z')
        edad = int((ahora - publicada).total_seconds() // 60)
        paso = cada_cuanto(edad)
        if paso is None:
            continue
        if m['id'] in ultima and edad - ultima[m['id']] < paso - 3:
            continue  # aún no le toca (3 min de margen: las acciones programadas se retrasan)
        tipo = 'reel' if m.get('media_product_type') == 'REELS' or m.get('media_type') == 'VIDEO' else 'carrusel' if m.get('media_type') == 'CAROUSEL_ALBUM' else 'foto'
        ins = insights(m['id'], REEL if tipo == 'reel' else FEED)
        fila = fila_publicacion(m, ins, tipo)
        nuevas.append(fila)
        evol.append(dict(id=m['id'], fecha=ahora.astimezone(MADRID).strftime('%Y-%m-%d %H:%M'), minutos=edad,
                         seguidores_cuenta=yo.get('followers_count'), **{k: fila.get(k) for k in COLS_EVOL[3:-1]}))
        fotos += 1
    if fotos:
        escribir_csv('evolucion.csv', evol, COLS_EVOL)
        juntar(nuevas)
    print(f'{fotos} fotos de publicaciones recientes')


def vigia():
    """Una vuelta del vigilante: fotos de las publicaciones recientes y, si la última sincronización tiene más de 6 h, sync.
    GitHub retrasa horas las acciones programadas; instagram-directo.yml llama a esto cada 10 minutos en un bucle que se releva solo."""
    est = leer_json('estado.json', {}) or {}
    try:
        seguir()
    except ErrorAPI as e:
        # Si Meta corta el acceso, se deja dicho en estado.json (el panel lo enseña) y se sale con el código 3:
        # el bucle para y no se releva; la programación de cada hora lo vuelve a intentar.
        print('seguir:', e)
        if not est.get('api_bloqueada'):
            est['api_bloqueada'] = {'desde': datetime.now(timezone.utc).isoformat(timespec='seconds'), 'mensaje': str(e)}
        else:
            est['api_bloqueada']['mensaje'] = str(e)
        escribir_json('estado.json', est)
        sys.exit(3)
    except OSError as e:
        print('seguir:', e)
    if est.pop('api_bloqueada', None):
        escribir_json('estado.json', est)
    try:
        ultima = datetime.fromisoformat(est.get('ultima_sync', ''))
    except ValueError:
        ultima = None
    if not ultima or datetime.now(timezone.utc) - ultima > timedelta(hours=6):
        sync(int(os.environ.get('DIAS') or 3))


# ------------------------------------------------------------ CSV de Meta Business Suite
def clave(h):
    import unicodedata
    h = unicodedata.normalize('NFD', h.strip().lower())
    return re.sub(r'\s+', '_', ''.join(c for c in h if unicodedata.category(c) != 'Mn'))


def importar(ruta):
    with open(ruta, encoding='utf-8-sig', newline='') as f:
        muestra = f.read(4096)
        f.seek(0)
        sep = ';' if muestra.split('\n')[0].count(';') > muestra.split('\n')[0].count(',') else ','
        filas = [{clave(k): (v or '').strip() for k, v in r.items() if k} for r in csv.DictReader(f, delimiter=sep)]
    if not filas:
        sys.exit('CSV vacío')
    ks = list(filas[0].keys())

    def busca(*pats):
        return next((k for k in ks if any(re.search(p, k) for p in pats)), None)
    c = dict(id=busca(r'^post_id$', 'identificador'), texto=busca(r'^description$', r'^descripcion$'),
             fecha=busca('publish_time', 'hora_de_publicacion', 'fecha_de_publicacion'), enlace=busca('permalink', 'enlace_permanente'),
             tipo=busca('post_type', 'tipo_de_publicacion'), vis=busca(r'^views$', r'^visualizaciones$', r'^impressions$', r'^impresiones$'),
             alc=busca(r'^reach$', r'^alcance$'), mg=busca(r'^likes$', r'^me_gusta$'), com=busca(r'^comments$', r'^comentarios$'),
             comp=busca(r'^shares$', 'compartid'), gua=busca(r'^saves$', 'guardad'), seg=busca(r'^follows$', 'seguimientos'), dur=busca('duration', 'duracion'))
    ingles = bool(busca('publish_time'))

    def fecha(v):
        m = re.match(r'^(\d{1,2})/(\d{1,2})/(\d{4})\s+(\d{1,2}):(\d{2})', v or '')
        if not m:
            return v
        a, b = int(m[1]), int(m[2])
        mmdd = False if a > 12 else True if b > 12 else ingles
        dd, mm = (b, a) if mmdd else (a, b)
        return f'{m[3]}-{mm:02d}-{dd:02d} {int(m[4]):02d}:{m[5]}'

    def tipo(t):
        t = (t or '').lower()
        return 'carrusel' if re.search('carousel|carrusel', t) else 'reel' if re.search('reel|video|vídeo', t) else 'historia' if re.search('stor|histori', t) else 'foto'
    g = lambda f, k: f.get(c[k], '') if c[k] else ''
    nuevas = [dict(id=g(f, 'id') or g(f, 'enlace'), fecha=fecha(g(f, 'fecha')), tipo=tipo(g(f, 'tipo')), tema=tema_de(g(f, 'texto')),
                   texto=g(f, 'texto'), enlace=g(f, 'enlace'), visualizaciones=g(f, 'vis'), alcance=g(f, 'alc'), me_gusta=g(f, 'mg'),
                   comentarios=g(f, 'com'), compartidos=g(f, 'comp'), guardados=g(f, 'gua'), seguidores_ganados=g(f, 'seg'), duracion_s=g(f, 'dur'))
              for f in filas]
    nuevas = [n for n in nuevas if n['id'] and n['fecha']]
    print(f'{len(nuevas)} publicaciones leídas; {juntar(nuevas)} en total')


if __name__ == '__main__':
    if len(sys.argv) >= 2 and sys.argv[1] == 'sync':
        dias = int(sys.argv[sys.argv.index('--dias') + 1]) if '--dias' in sys.argv else int(os.environ.get('DIAS') or 3)
        sync(dias, '--completo' in sys.argv)
    elif len(sys.argv) == 2 and sys.argv[1] == 'seguir':
        seguir()
    elif len(sys.argv) == 2 and sys.argv[1] == 'vigia':
        vigia()
    elif len(sys.argv) == 3 and sys.argv[1] == 'importar':
        importar(sys.argv[2])
    else:
        sys.exit(__doc__)
