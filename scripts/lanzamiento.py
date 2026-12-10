"""Marca o desmarca casillas del plan de lanzamiento (datos/lanzamiento.json, pestaña «lanzamiento.» del panel) y lo sube.

    py scripts/lanzamiento.py hecho <id> [<id> ...]
    py scripts/lanzamiento.py pendiente <id> [<id> ...]
    py scripts/lanzamiento.py ver                 lista las casillas con su id (no sube nada)
Opciones: --sin-subir (solo escribe el archivo).

El repositorio es público: nada privado en los textos.
"""
import datetime, json, subprocess, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
ARCHIVO = RAIZ / 'datos' / 'lanzamiento.json'


def casillas(d):
    for f in d['fases']:
        for i in f['items']:
            yield f['titulo'], i
    for i in d.get('despues', []):
        yield 'para después.', i


def main(args):
    sys.stdout.reconfigure(encoding="utf-8")
    subir = '--sin-subir' not in args
    args = [a for a in args if a != '--sin-subir']
    if not args:
        sys.exit(__doc__)
    if subir and args[0] != 'ver':
        subprocess.run(['git', '-C', str(RAIZ), 'pull', '--rebase', '--autostash', '-q'], check=False)
    d = json.loads(ARCHIVO.read_text(encoding='utf-8'))
    orden, ids = args[0], args[1:]
    if orden == 'ver':
        for fase, i in casillas(d):
            print(f"[{'x' if i.get('hecho') else ' '}] {i['id']:<24} {fase} {i['texto']}")
        return
    if orden not in ('hecho', 'pendiente') or not ids:
        sys.exit(__doc__)
    por_id = {i['id']: i for _, i in casillas(d)}
    faltan = [x for x in ids if x not in por_id]
    if faltan:
        sys.exit('No existen: ' + ', '.join(faltan))
    for x in ids:
        por_id[x]['hecho'] = orden == 'hecho'
    d['actualizado'] = datetime.date.today().isoformat()
    ARCHIVO.write_text(json.dumps(d, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    if subir:
        subprocess.run(['git', '-C', str(RAIZ), 'add', str(ARCHIVO)], check=True)
        subprocess.run(['git', '-C', str(RAIZ), 'commit', '-q', '-m', f"Lanzamiento: {orden} {', '.join(ids)}"], check=True)
        subprocess.run(['git', '-C', str(RAIZ), 'push', '-q'], check=True)
    print(f"{orden}: {', '.join(ids)}")


if __name__ == '__main__':
    main(sys.argv[1:])
