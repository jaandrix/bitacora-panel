"""Publica en Instagram un borrador de borradores/ (lo crea scripts/borrador.py), solo con aprobación explícita.

  python scripts/publicar.py                 # lista los borradores y su estado
  python scripts/publicar.py ID              # enseña el borrador y cómo aprobarlo; no publica
  python scripts/publicar.py ID --seco       # prueba en seco: comprueba todo y enseña lo que haría, sin red
  python scripts/publicar.py ID --si         # «sí» a ESTE borrador: lo publica ahora
  python scripts/publicar.py ID --si --esperar   # «sí», pero lo publica a la hora del borrador (deja la ventana abierta)
  python scripts/publicar.py ID --si --url https://…   # si el archivo ya está en una URL pública

Cómo publica (API de Instagram con inicio de sesión de Instagram, permiso instagram_business_content_publish):
  1. Sube el archivo editado a una URL pública temporal (litterbox.catbox.moe, caduca en 1 h), porque la API
     no acepta archivos, solo URLs que Instagram descarga.
  2. Crea el contenedor (POST /<usuario>/media con image_url o media_type=REELS + video_url, y el pie).
  3. Espera a que el contenedor esté FINISHED y lo publica (POST /<usuario>/media_publish).
  4. Lo añade a datos/instagram/publicaciones.csv con original=si y marca el borrador como publicado.
El token va en la variable de entorno IG_TOKEN, nunca en el repositorio. La API publica en el momento:
la hora del borrador es la recomendada para lanzar este comando.
"""
import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
for _s in (sys.stdout, sys.stderr):  # la consola de Windows no es UTF-8
    _s.reconfigure(encoding='utf-8', errors='replace')
import borrador as B  # noqa: E402
import instagram  # noqa: E402

API = instagram.API
SUBIDA = 'https://litterbox.catbox.moe/resources/internals/api.php'
MAX_PIE = 2200


class ErrorAPI(Exception):
    pass


def peticion(metodo, ruta, datos=None):
    """Llamada a la API con el token en el cuerpo o en la consulta (nunca se imprime)."""
    datos = dict(datos or {}, access_token=os.environ['IG_TOKEN'])
    url = f'{API}/{ruta}'
    if metodo == 'GET':
        req = urllib.request.Request(f'{url}?{urllib.parse.urlencode(datos)}')
    else:
        req = urllib.request.Request(url, data=urllib.parse.urlencode(datos).encode(), method='POST')
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        try:
            msg = json.load(e).get('error', {}).get('message', str(e))
        except Exception:
            msg = str(e)
        raise ErrorAPI(msg) from None


def subir_temporal(ruta):
    """Sube el archivo a litterbox (1 h) y devuelve la URL pública."""
    limite = '----pulsos' + uuid.uuid4().hex
    cuerpo = b''.join([
        f'--{limite}\r\nContent-Disposition: form-data; name="reqtype"\r\n\r\nfileupload\r\n'.encode(),
        f'--{limite}\r\nContent-Disposition: form-data; name="time"\r\n\r\n1h\r\n'.encode(),
        f'--{limite}\r\nContent-Disposition: form-data; name="fileToUpload"; filename="{ruta.name}"\r\n'
        f'Content-Type: {"video/mp4" if ruta.suffix == ".mp4" else "image/jpeg"}\r\n\r\n'.encode(),
        ruta.read_bytes(), f'\r\n--{limite}--\r\n'.encode(),
    ])
    req = urllib.request.Request(SUBIDA, data=cuerpo, method='POST', headers={
        'Content-Type': f'multipart/form-data; boundary={limite}', 'User-Agent': 'pulsos-publicar/1'})
    with urllib.request.urlopen(req, timeout=300) as r:
        url = r.read().decode('utf-8', 'replace').strip()
    if not url.startswith('https://'):
        sys.exit(f'La subida temporal falló: {url[:200]}')
    return url


# ------------------------------------------------------------ comprobaciones
def cargar(bid):
    if not bid.replace('-', '').isalnum():
        sys.exit('Identificador de borrador no válido.')
    p = B.BORRADORES / f'{bid}.json'
    if not p.exists():
        sys.exit(f'No existe el borrador {bid}. Mira la lista con: python scripts/publicar.py')
    return p, json.loads(p.read_text(encoding='utf-8'))


def comprobar(b):
    """Devuelve la lista de problemas que impiden publicarlo."""
    malos = []
    archivo = B.BORRADORES / b.get('archivo', '')
    if b.get('estado') == 'publicado':
        malos.append(f'ya está publicado ({b.get("permalink", "sin enlace")})')
    if not archivo.is_file():
        malos.append(f'falta el archivo borradores/{b.get("archivo")}')
    elif B.sha256(archivo) != b.get('sha256'):
        malos.append('el archivo ha cambiado desde que se creó el borrador: vuelve a crearlo para aprobar lo que se va a publicar')
    if b.get('origen') != 'propio' and (not b.get('fuente', {}).get('autor') or '[AUTOR]' in b.get('pie', '')):
        malos.append('el pie no cita al autor original (vuelve a crearlo con --autor)')
    if len(b.get('pie', '')) > MAX_PIE:
        malos.append(f'el pie pasa de {MAX_PIE} caracteres')
    if b.get('pie', '').count('#') > 30:
        malos.append('más de 30 etiquetas')
    if b.get('tipo') not in ('reel', 'foto'):
        malos.append(f'tipo desconocido: {b.get("tipo")}')
    return malos


def resumen(b):
    print(f'Borrador {b["id"]} · {b["tipo"]} · {b["estado"]}')
    print(f'  archivo: borradores/{b["archivo"]}')
    f = b['fuente']
    print(f'  fuente:  meme propio, {f.get("archivo")}' if b.get('origen') == 'propio' else f'  fuente:  {f["url"]} (autor: {f.get("autor") or "?"})')
    print(f'  hora:    {b["hora_propuesta"]} ({b.get("motivo_hora", "")})')
    print('  pie:\n    ' + b['pie'].replace('\n', '\n    '))


def listar():
    bs = B.leer_borradores()
    if not bs:
        print('No hay borradores. Crea uno con: python scripts/borrador.py URL "idea"')
    for b in bs:
        print(f'{b["id"]}  {b["estado"]:<10} {b["tipo"]:<5} {b["hora_propuesta"]}  {b["idea"][:60]}')


# ------------------------------------------------------------ publicar
def publicar(ruta_json, b, url_publica=None):
    if not os.environ.get('IG_TOKEN'):
        sys.exit('Falta el token de Instagram: no se ha publicado nada.\n'
                 'Ponlo solo en esta terminal (no en el repositorio):  $env:IG_TOKEN = "…"\n'
                 'Necesita una cuenta profesional y el permiso instagram_business_content_publish en la app de Meta.')
    archivo = B.BORRADORES / b['archivo']
    try:
        yo = peticion('GET', 'me', {'fields': 'user_id,username'})
        usuario = yo.get('user_id') or yo.get('id')
        print(f'Cuenta: @{yo.get("username")}')
        if not url_publica:
            print('Subiendo el archivo a una URL temporal (1 h)…')
            url_publica = subir_temporal(archivo)
        datos = {'caption': b['pie']}
        if b['tipo'] == 'reel':
            datos.update(media_type='REELS', video_url=url_publica, share_to_feed='true')
        else:
            datos.update(image_url=url_publica)
        contenedor = peticion('POST', f'{usuario}/media', datos)['id']
        print(f'Contenedor {contenedor}; esperando a que Instagram procese el archivo…')
        for _ in range(120):
            estado = peticion('GET', contenedor, {'fields': 'status_code,status'})
            if estado.get('status_code') == 'FINISHED':
                break
            if estado.get('status_code') in ('ERROR', 'EXPIRED'):
                sys.exit(f'Instagram rechazó el archivo: {estado.get("status")}. No se ha publicado nada.')
            time.sleep(5)
        else:
            sys.exit('Instagram tarda demasiado en procesarlo; no se ha publicado. Prueba otra vez en un rato.')
        media_id = peticion('POST', f'{usuario}/media_publish', {'creation_id': contenedor})['id']
        m = peticion('GET', media_id, {'fields': 'id,permalink,timestamp'})
    except ErrorAPI as e:
        sys.exit(f'La API de Instagram ha dicho: {e}')

    fecha = B.a_madrid(datetime.strptime(m['timestamp'], '%Y-%m-%dT%H:%M:%S%z')) if m.get('timestamp') else B.ahora_madrid()
    f = b['fuente']
    instagram.juntar([{
        'id': media_id, 'fecha': fecha.strftime('%Y-%m-%d %H:%M'), 'tipo': b['tipo'], 'tema': b.get('tema') or instagram.tema_de(b['pie']),
        'original': 'si', 'texto': b['pie'].replace('\r', ' '), 'enlace': m.get('permalink', ''),
        'duracion_s': b.get('duracion_s', ''), 'notas': f'borrador {b["id"]}; ' + (f'propio, {f.get("archivo")}' if b.get('origen') == 'propio' else f'editado de @{f["autor"]} ({f["plataforma"]}) {f["url"]}'),
    }])
    b.update(estado='publicado', publicado=fecha.strftime('%Y-%m-%d %H:%M'), media_id=media_id, permalink=m.get('permalink'))
    ruta_json.write_text(json.dumps(b, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
    print(f'Publicado: {m.get("permalink")}\nAñadido a datos/instagram/publicaciones.csv con original=si (súbelo al repo con git).')


def en_seco(b, url_publica=None):
    print('PRUEBA EN SECO: no se sube ni se publica nada.\n')
    resumen(b)
    archivo = B.BORRADORES / b['archivo']
    print(f'\nToken IG_TOKEN: {"presente" if os.environ.get("IG_TOKEN") else "FALTA (la publicación real fallaría aquí)"}')
    print('Pasos que daría con --si:')
    print('  1. GET  me?fields=user_id,username')
    print(f'  2. {"usar " + url_publica if url_publica else f"subir {archivo.name} ({archivo.stat().st_size / 1e6:.1f} MB) a litterbox.catbox.moe (1 h)"}')
    campos = 'media_type=REELS, video_url, share_to_feed=true' if b['tipo'] == 'reel' else 'image_url'
    print(f'  3. POST <usuario>/media  ({campos}, caption de {len(b["pie"])} caracteres)')
    print('  4. GET  <contenedor>?fields=status_code  hasta FINISHED')
    print('  5. POST <usuario>/media_publish  creation_id=<contenedor>')
    print('  6. añadir a datos/instagram/publicaciones.csv con original=si y marcar el borrador como publicado')


def main():
    ap = argparse.ArgumentParser(description='Publica un borrador aprobado en Instagram.')
    ap.add_argument('id', nargs='?', help='identificador del borrador (nombre del .json sin extensión)')
    g = ap.add_mutually_exclusive_group()
    g.add_argument('--si', action='store_true', help='aprobación explícita de ESTE borrador: publicarlo ahora')
    g.add_argument('--seco', action='store_true', help='prueba en seco, sin red')
    ap.add_argument('--url', help='URL pública del archivo, si ya está subido')
    ap.add_argument('--esperar', action='store_true', help='con --si: esperar a la hora del borrador y publicarlo entonces')
    a = ap.parse_args()
    if not a.id:
        return listar()
    ruta, b = cargar(a.id)
    malos = comprobar(b)
    if a.seco:
        en_seco(b, a.url)
        print('\nResultado: ' + ('se podría publicar.' if not malos else 'NO se podría publicar:\n  - ' + '\n  - '.join(malos)))
        return
    if malos:
        sys.exit('No se publica:\n  - ' + '\n  - '.join(malos))
    if not a.si:
        resumen(b)
        print(f'\nNo se ha publicado. Para publicarlo hace falta tu «sí» a este borrador: python scripts/publicar.py {b["id"]} --si')
        return
    if a.url and not a.url.startswith('https://'):
        sys.exit('--url tiene que ser https://')
    if not os.environ.get('IG_TOKEN'):
        publicar(ruta, b, a.url)  # se para con el aviso del token antes de esperar
    if a.esperar:
        hora = datetime.strptime(b['hora_propuesta'], '%Y-%m-%d %H:%M')
        falta = (hora - B.ahora_madrid()).total_seconds()
        if falta > 0:
            print(f'Esperando a las {b["hora_propuesta"]} (hora de Madrid) para publicarlo; deja esta ventana abierta…')
            while (hora - B.ahora_madrid()).total_seconds() > 0:
                time.sleep(min(60, max(1, (hora - B.ahora_madrid()).total_seconds())))
        ruta, b = cargar(b['id'])  # por si ha cambiado mientras tanto
        malos = comprobar(b)
        if malos:
            sys.exit('No se publica:\n  - ' + '\n  - '.join(malos))
    publicar(ruta, b, a.url)


if __name__ == '__main__':
    main()
