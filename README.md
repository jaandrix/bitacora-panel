# Pulsos

Panel de métricas, publicado en https://jaandrix.github.io/bitacora-panel/. Tiene dos apartados, que se cambian arriba en la barra lateral (o con `#bitacora` y `#instagram` en el enlace):

- **Bitácora**: todo lo que había antes en el «pulso del proyecto» (resumen, tareas, decisiones, encuesta, auditoría, uso de la app, redes y vídeos…).
- **Instagram**: estadísticas de la cuenta de memes (`instagram.js`). Lee `datos/instagram/`, que rellena `scripts/instagram.py` con la API de Instagram cada 6 horas (acción `instagram.yml`, secreto `IG_TOKEN`; opcional `GH_PAT` para renovar el token solo) o importando el CSV de Meta Business Suite (`python scripts/instagram.py importar archivo.csv`). El formato está en la pestaña «datos.» del apartado.

Los datos van en `datos/` (`videos.csv`, `web.csv`, `seguidores.csv`); el formato está en la pestaña Ajustes del panel. El panel los vuelve a leer cada minuto.

Este repositorio es público: aquí solo van el panel y las métricas, nada del cerebro del proyecto.

## Publicar en Instagram (borrador → «sí» → publicación)

Desde abril de 2026 Instagram deja de recomendar a las cuentas que sobre todo republican, así que nada se sube tal cual: cada meme lleva rótulo propio, montaje y crédito al autor.

1. **Borrador** (no publica nada): `python scripts/borrador.py URL "idea del chiste"`. URL de X, Instagram o TikTok. Descarga el medio con yt-dlp en `descargas/` (no fiable), lo edita (rótulo arriba, vertical con fondo desenfocado, «vía @autor» abajo, sin metadatos), redacta el pie con el crédito y propone la hora con la misma puntuación que el panel (`IG_HUECOS_BASE` + datos propios, a 3 h de lo demás). Deja `borradores/ID.mp4|.jpg` y `borradores/ID.json`. Opciones: `--rotulo`, `--autor` (si no sale solo; sin autor no se publica), `--hora "AAAA-MM-DD HH:MM"`, `--archivo` (si yt-dlp no puede bajarlo, p. ej. fotos de X).
2. **Revisar**: mira el archivo y el pie. `python scripts/publicar.py` lista los borradores; `python scripts/publicar.py ID --seco` lo comprueba todo sin tocar la red.
3. **Publicar**, solo tras decir «sí» a ese borrador concreto, a la hora propuesta (la API publica en el momento): `python scripts/publicar.py ID --si`. Sube el archivo a una URL temporal (litterbox.catbox.moe, 1 h; o `--url` si ya está subido), crea el contenedor, lo publica y lo añade a `datos/instagram/publicaciones.csv` con `original=si`. Después, sube ese CSV con git. Si el archivo cambió desde el borrador, o ya se publicó, se niega.

**Memes propios, tal cual**: guárdalos en `C:\Users\jandr\Downloads\memes` y ejecuta `python scripts/borrador.py carpeta [--pie "texto"] [--hora "AAAA-MM-DD HH:MM"]`. Crea un borrador por cada archivo nuevo sin rótulo ni montaje y con las mismas proporciones. Las fotos pasan a JPEG con los mismos píxeles, porque la API no admite PNG. Solo si la proporción no cabe en el feed (de 4:5 a 1,91:1) se añaden bandas blancas, sin recortar. Los mp4 se copian tal cual. Para publicarlo a su hora, deja abierta la terminal con `python scripts/publicar.py ID --si --esperar`.

Requisitos: `pip install -U yt-dlp pillow` y ffmpeg en el PATH. El token va solo en la terminal (`$env:IG_TOKEN = "…"`), nunca en el repo; sin él `publicar.py` se para con un aviso. Necesita cuenta profesional y una app de Meta con `instagram_business_content_publish`. `borradores/` y `descargas/` no se suben (están en `.gitignore`), porque el repo y la web son públicos.

## Tareas

La pestaña Tareas lee `datos/tareas.json`, que Claude actualiza desde el chat con `scripts/tarea.py` (cada cambio es un commit y el panel lo vuelve a leer cada 20 s). Los recordatorios son las incidencias abiertas de este repositorio, y «en directo» mezcla el registro de Claude con los últimos commits de `jaandrix/agenda`. Como el repositorio es público, ahí no va nada privado.
