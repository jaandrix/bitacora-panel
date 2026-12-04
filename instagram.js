// Pulsos, apartado «Instagram». Lee datos/instagram/ (publicaciones.csv, cuenta.csv, audiencia.json, estado.json),
// que rellena scripts/instagram.py (API de Instagram, cada 6 h con GitHub Actions) o el importador del CSV de Meta.
// Usa las utilidades de index.html (esc, nf, compacto, pct, leerCSV, numero, fecha, variacion, filasBarras, guardado…).

const IG_RUTA = 'datos/instagram/';
const IG_VISTAS = [['resumen', 'resumen.'], ['directo', 'directo.'], ['conclusiones', 'conclusiones.'], ['publicaciones', 'publicaciones.'], ['horarios', 'horarios.'], ['contenido', 'formatos y temas.'], ['crecimiento', 'crecimiento.'], ['audiencia', 'audiencia.'], ['estudio', 'estudio.'], ['datos', 'datos.']];
const IG_TIPOS = { foto: 'Foto', carrusel: 'Carrusel', reel: 'Reel', historia: 'Historia' };
const IG_TEMAS = { actualidad: 'Actualidad', famosos: 'Famosos', internacional: 'Internacional', nacional: 'Nacional', videojuegos: 'Videojuegos', deportes: 'Deportes', otros: 'Otros' };
const IG_DIAS = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'];
const IG_METRICAS = {
  meGusta: { etq: 'Me gusta', fmt: v => compacto(v) },
  alcance: { etq: 'Alcance', fmt: v => compacto(v) },
  visualizaciones: { etq: 'Visualizaciones', fmt: v => compacto(v) },
  envios: { etq: 'Envíos por alcance', fmt: v => pct(v, 2) },
  guardados: { etq: 'Guardados por alcance', fmt: v => pct(v, 2) },
  interaccion: { etq: 'Interacción por alcance', fmt: v => pct(v, 1) },
  seguidores: { etq: 'Seguidores ganados', fmt: v => nf(v) },
};
// Huecos de partida para España y público de 16 a 25 años (pestaña «estudio.»), hasta que haya datos propios.
const IG_HUECOS_BASE = [
  { dias: [0, 1, 2, 3, 4], ini: 14, fin: 15.5, peso: 0.85, por: 'salida de clase y comida' },
  { dias: [0, 1, 2, 3, 4, 6], ini: 21, fin: 23.5, peso: 1, por: 'después de cenar, el pico del día' },
  { dias: [0, 1, 2, 3, 4], ini: 18.5, fin: 20, peso: 0.75, por: 'tarde, vuelta a casa' },
  { dias: [5, 6], ini: 12, fin: 14, peso: 0.8, por: 'mañana de fin de semana' },
  { dias: [4, 5], ini: 22, fin: 24.5, peso: 0.95, por: 'noche de viernes y sábado (más tarde)' },
];

const ig = {
  vista: guardado('ig-vista') || 'resumen',
  periodo: guardado('ig-periodo') || '30',
  periodoConc: guardado('ig-periodo-conc') || 'todo', // las conclusiones necesitan muchas publicaciones
  ejemplo: guardado('ig-ejemplo') === '1',
  metricaMapa: guardado('ig-mapa') || 'meGusta',
  filtro: { tipo: 'todos', tema: 'todos', q: '' },
  orden: { campo: 'fecha', dir: 'descending' },
  datos: { posts: [], cuenta: [], audiencia: null, estado: null }, origen: 'cargando', actualizado: null,
};
const igMediana = a => { const v = a.filter(x => x != null && isFinite(x)).sort((x, y) => x - y); if (!v.length) return null; const m = v.length >> 1; return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };
const igSuma = (a, k) => { const v = a.map(x => x[k]).filter(x => x != null); return v.length ? v.reduce((s, x) => s + x, 0) : null; };
const igRatio = (a, k) => { const ok = a.filter(p => p[k] != null && p.alcance); if (!ok.length) return null; return ok.reduce((s, p) => s + p[k], 0) / ok.reduce((s, p) => s + p.alcance, 0); };
// En el móvil las gráficas se dibujan más estrechas: así el texto de los ejes no queda diminuto al encogerse.
const igMovil = () => innerWidth < 600;
const igW = w => igMovil() ? Math.round(w * 0.56) : w;
const igHora = d => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
const igDia = d => (d.getDay() + 6) % 7; // lunes = 0
const igFmtHora = h => { const x = ((h % 24) + 24) % 24; return `${String(Math.floor(x)).padStart(2, '0')}:${x % 1 ? '30' : '00'}`; };

// Barras horizontales (como filasBarras, pero escaladas también para proporciones menores que 1).
function igBarras(items, fmt) {
  const max = Math.max(1e-9, ...items.map(i => i.valor || 0));
  return `<div class="barras">${items.map(i => `<div class="barra-fila"><span class="nombre">${esc(i.nombre)}${i.detalle ? `<small>${i.detalle}</small>` : ''}</span><div class="pista" aria-hidden="true"><i class="azul" style="width:${(i.valor || 0) / max * 100}%"></i></div><span class="cifra">${i.valor != null ? fmt(i.valor) : '–'}</span></div>`).join('')}</div>`;
}

// ------------------------------------------------------------ carga
function igNormalizar(c) {
  const posts = (c.posts || []).map((r, i) => {
    const f = fecha(r.fecha); if (!f) return null;
    const p = {
      id: r.id || 'p' + i, fecha: f, tipo: IG_TIPOS[r.tipo] ? r.tipo : 'foto', tema: IG_TEMAS[r.tema] ? r.tema : 'otros',
      original: r.original === 'si' || r.original === 'sí' ? true : r.original === 'no' ? false : null,
      texto: r.texto || '', enlace: r.enlace || '', notas: r.notas || '',
      visualizaciones: numero(r.visualizaciones), alcance: numero(r.alcance), meGusta: numero(r.me_gusta), comentarios: numero(r.comentarios),
      compartidos: numero(r.compartidos), guardados: numero(r.guardados), seguidores: numero(r.seguidores_ganados),
      perfil: numero(r.visitas_perfil), tiempoMedio: numero(r.tiempo_medio_s), duracion: numero(r.duracion_s),
    };
    // En publicaciones antiguas Instagram da a veces un alcance imposible (5 cuentas y 1.500 me gusta): no se usa.
    if (p.alcance != null && p.meGusta != null && p.meGusta > p.alcance) { p.alcance = null; p.alcanceDudoso = true; }
    const partes = [p.meGusta, p.comentarios, p.compartidos, p.guardados].filter(x => x != null);
    p.interacciones = partes.length ? partes.reduce((a, b) => a + b, 0) : null;
    p.hashtags = (p.texto.match(/#[\p{L}\p{N}_]+/gu) || []).length;
    return p;
  }).filter(Boolean).sort((a, b) => a.fecha - b.fecha);
  // Huecos entre publicaciones del feed (las historias no cuentan).
  let prev = null;
  posts.forEach(p => { if (p.tipo === 'historia') return; p.hueco = prev ? (p.fecha - prev.fecha) / 36e5 : null; prev = p; });
  const cuenta = (c.cuenta || []).map(r => ({
    fecha: fecha(r.fecha), seguidores: numero(r.seguidores), siguiendo: numero(r.siguiendo), publicaciones: numero(r.publicaciones),
    alcance: numero(r.alcance), visualizaciones: numero(r.visualizaciones), interacciones: numero(r.interacciones), cuentasInteraccion: numero(r.cuentas_interaccion),
    perfil: numero(r.visitas_perfil), enlace: numero(r.toques_enlace), altas: numero(r.altas), bajas: numero(r.bajas),
  })).filter(x => x.fecha).sort((a, b) => a.fecha - b.fecha);
  return { posts, cuenta, audiencia: c.audiencia || null, estado: c.estado || null };
}

async function igCargar() {
  if (ig.ejemplo) { ig.datos = igNormalizar(igEjemplo()); igIndices(ig.datos.posts); ig.origen = 'ejemplo'; ig.actualizado = new Date(); return igPintar(); }
  const t = '?t=' + Date.now();
  const leer = async (n, json) => { try { const r = await fetch(IG_RUTA + n + t, { cache: 'no-store' }); if (!r.ok) return null; return json ? r.json() : leerCSV(await r.text()); } catch (e) { return null; } };
  const [posts, cuenta, audiencia, est, hist, evol] = await Promise.all([leer('publicaciones.csv'), leer('cuenta.csv'), leer('audiencia.json', 1), leer('estado.json', 1), leer('historial_seguidores.csv'), leer('evolucion.csv')]);
  ig.datos = igNormalizar({ posts: posts || [], cuenta: cuenta || [], audiencia, estado: est });
  igIndices(ig.datos.posts);
  ig.datos.evolucion = {};
  (evol || []).forEach(e => { (ig.datos.evolucion[e.id] ||= []).push({ min: numero(e.minutos), alcance: numero(e.alcance), vis: numero(e.visualizaciones), meGusta: numero(e.me_gusta), comentarios: numero(e.comentarios), compartidos: numero(e.compartidos), guardados: numero(e.guardados), seguidores: numero(e.seguidores_ganados), cuenta: numero(e.seguidores_cuenta) }); });
  // Son totales acumulados: no pueden bajar. La API a veces devuelve 0 en una foto suelta (p. ej. envíos), así que se arrastra el máximo.
  Object.values(ig.datos.evolucion).forEach(l => {
    l.sort((a, b) => a.min - b.min);
    const max = {};
    l.forEach(p => ['alcance', 'vis', 'meGusta', 'comentarios', 'compartidos', 'guardados', 'seguidores'].forEach(k => {
      if (p[k] != null && !isNaN(p[k])) { max[k] = Math.max(max[k] ?? 0, p[k]); p[k] = max[k]; }
    }));
  });
  ig.datos.historial = (hist || []).map(h => ({ fecha: fecha(h.fecha), n: numero(h.nuevos) })).filter(h => h.fecha && h.n);
  ig.origen = posts || cuenta ? 'carpeta' : 'vacio'; ig.actualizado = new Date();
  igPintar();
}

// ------------------------------------------------------------ periodos
function igRango(id) {
  const fin = new Date(); fin.setHours(23, 59, 59, 999);
  if (id === 'todo') { const p = ig.datos.posts[0]?.fecha || ig.datos.cuenta[0]?.fecha || new Date(); const ini = new Date(p); ini.setHours(0, 0, 0, 0); return [ini, fin]; }
  const ini = new Date(fin); ini.setDate(ini.getDate() - +id + 1); ini.setHours(0, 0, 0, 0); return [ini, fin];
}
const igPrevio = ([a, b]) => { const l = b - a; return [new Date(a - l - 1), new Date(a - 1)]; };
const igDentro = (f, [a, b]) => f >= a && f <= b;
const igFeed = r => ig.datos.posts.filter(p => p.tipo !== 'historia' && igDentro(p.fecha, r));
const igDiasDe = ([a, b]) => Math.max(1, Math.round((b - a) / 864e5));

// ------------------------------------------------------------ pintado general
function igPintar() {
  const nav = document.getElementById('nav-ig');
  nav.innerHTML = IG_VISTAS.map(([id, etq]) => `<button type="button" data-ig="${id}"${id === ig.vista ? ' aria-current="page"' : ''}>${etq}</button>`).join('');
  IG_VISTAS.forEach(([id]) => document.getElementById('ig-' + id).classList.toggle('oculto', id !== ig.vista));
  document.getElementById('ig-titulo').textContent = ig.vista === 'resumen' ? 'instagram.' : IG_VISTAS.find(v => v[0] === ig.vista)[1];
  const sel = document.getElementById('ig-periodo');
  const per = ig.vista === 'conclusiones' ? ig.periodoConc : ig.periodo;
  sel.innerHTML = [['7', 'últimos 7 días'], ['30', 'últimos 30 días'], ['90', 'últimos 90 días'], ['365', 'último año'], ['730', 'últimos 2 años'], ['todo', 'desde el principio']].map(([v, e]) => `<option value="${v}"${v === per ? ' selected' : ''}>${e}</option>`).join('');
  sel.classList.toggle('oculto', ['estudio', 'datos', 'audiencia', 'directo'].includes(ig.vista));
  document.getElementById('ig-aviso').classList.toggle('visible', ig.origen === 'ejemplo');
  const est = ig.datos.estado;
  document.getElementById('ig-subtitulo').textContent = ig.origen === 'ejemplo' ? 'Datos ficticios para ver cómo queda' :
    est?.cuenta ? `@${est.cuenta}${est.ultima_sync ? ', al día del ' + igFechaLarga(est.ultima_sync) : ''}` : 'Sin conectar todavía: mira la pestaña «datos.»';
  if (document.getElementById('espacio-instagram').classList.contains('oculto')) return;
  const r = igRango(per);
  ({ resumen: igResumen, directo: igDirecto, conclusiones: igConclusiones, publicaciones: igPublicaciones, horarios: igHorarios, contenido: igContenido, crecimiento: igCrecimiento, audiencia: igAudiencia, estudio: igEstudio, datos: igDatos })[ig.vista](r);
}
function igFechaLarga(s) { const d = new Date(s); return isNaN(d) ? s : `${d.getDate()} de ${MESES[d.getMonth()]}, ${igHora(d)}`; }
const igVacio = (txt) => `<div class="tarjeta vacio-grande c12"><b>Aún no hay datos de Instagram</b>${txt || 'Conecta la cuenta o importa el CSV de Meta (pestaña «datos.»). Mientras, puedes <button type="button" class="enlace-boton" data-ig-ejemplo>ver el panel con datos de ejemplo</button>.'}</div>`;
const igKpi = (etq, valor, extra, clase = '') => `<div class="tarjeta kpi c3 ${clase}"><span class="etq">${etq}</span><div class="fila">${valor != null ? `<span class="valor">${valor}</span>${extra || ''}` : sinDatos()}</div></div>`;

// ------------------------------------------------------------ resumen
function igResumen(r) {
  const el = document.getElementById('ig-resumen');
  const { posts, cuenta } = ig.datos;
  if (!posts.length && !cuenta.length) { el.innerHTML = `<div class="rejilla">${igVacio()}${igTarjetaHueco()}</div>`; return; }
  const act = igFeed(r), prev = igFeed(igPrevio(r));
  const cAct = cuenta.filter(c => igDentro(c.fecha, r)), cPrev = cuenta.filter(c => igDentro(c.fecha, igPrevio(r)));
  const ultimo = [...cuenta].reverse().find(c => c.seguidores != null);
  const inicio = cAct.find(c => c.seguidores != null);
  const ganados = ultimo && inicio ? ultimo.seguidores - inicio.seguidores : igSuma(act, 'seguidores');
  const alc = igSuma(cAct, 'alcance') ?? igSuma(act, 'alcance'), alcP = igSuma(cPrev, 'alcance') ?? igSuma(prev, 'alcance');
  const vis = igSuma(cAct, 'visualizaciones') ?? igSuma(act, 'visualizaciones'), visP = igSuma(cPrev, 'visualizaciones') ?? igSuma(prev, 'visualizaciones');
  const env = igRatio(act, 'compartidos'), envP = igRatio(prev, 'compartidos');
  const gua = igRatio(act, 'guardados'), guaP = igRatio(prev, 'guardados');
  const porDia = act.length / igDiasDe(r);
  const sigue = ultimo?.seguidores;
  const top = [...act].sort((a, b) => (b.alcance ?? -1) - (a.alcance ?? -1)).slice(0, 5);
  const topEnv = [...act].filter(p => p.alcance > 50).sort((a, b) => (b.compartidos / b.alcance) - (a.compartidos / a.alcance)).slice(0, 5);
  el.innerHTML = `<div class="rejilla">
    ${igKpi('Seguidores', sigue != null ? compacto(sigue) : null, ganados != null ? `<span class="var ${ganados >= 0 ? 'sube' : 'baja'}">${ganados >= 0 ? '+' : '−'}${nf(Math.abs(ganados))} en el periodo</span>` : '', 'oscura')}
    ${igKpi('Alcance (cuentas)', alc != null ? compacto(alc) : null, variacion(alc, alcP))}
    ${igKpi('Visualizaciones', vis != null ? compacto(vis) : null, variacion(vis, visP))}
    ${igKpi('Publicaciones al día', act.length ? nf(porDia, 1) : null, `<span class="extra">${nf(act.length)} en el feed</span>`, porDia > 4 ? 'atencion' : '')}
    ${igKpi('Envíos por alcance', pct(env, 2), variacionPuntos(env, envP), '')}
    ${igKpi('Guardados por alcance', pct(gua, 2), variacionPuntos(gua, guaP))}
    ${igKpi('Interacción por alcance', pct(igRatio(act, 'interacciones')), variacionPuntos(igRatio(act, 'interacciones'), igRatio(prev, 'interacciones')))}
    ${igKpi('Seguidores por 1.000 de alcance', alc && ganados != null ? nf(ganados / alc * 1000, 1) : null, '<span class="extra">conversión</span>')}
    <div class="tarjeta c8"><div class="tarjeta-cab"><div><h2>Seguidores</h2><p class="sub">Uno por día, de la API (o el CSV de cuenta)</p></div></div>${igLinea(cAct.filter(c => c.seguidores != null).map(c => ({ x: c.fecha, y: c.seguidores })), nf)}</div>
    ${igTarjetaHueco('c4')}
    <div class="tarjeta c6"><div class="tarjeta-cab"><div><h2>Lo que más ha llegado</h2><p class="sub">Por alcance, en el periodo</p></div><button type="button" class="boton" data-ig="publicaciones">ver todas</button></div>${igMini(top, p => compacto(p.alcance))}</div>
    <div class="tarjeta c6"><div class="tarjeta-cab"><div><h2>Lo que más se ha enviado</h2><p class="sub">Envíos por alcance: la señal que más reparte a quien no te sigue</p></div></div>${igMini(topEnv, p => pct(p.compartidos / p.alcance, 1))}</div>
    ${igTarjetaConclusiones()}
    <div class="tarjeta c12"><div class="tarjeta-cab"><div><h2>Avisos</h2><p class="sub">Lo que el panel ve en tus datos</p></div></div>${igAvisos(r, act, porDia)}</div>
  </div>`;
}
// Las conclusiones más firmes de todo el historial, en corto.
function igTarjetaConclusiones() {
  const { H, n } = igAnalizar(igRango(ig.periodoConc));
  if (n < 10) return '';
  const peso = { clara: 0, indicio: 1 };
  const top = Object.values(H).filter(h => h.fuerza in peso).sort((a, b) => peso[a.fuerza] - peso[b.fuerza]).slice(0, 4);
  if (!top.length) return '';
  return `<div class="tarjeta c12"><div class="tarjeta-cab"><div><h2>Lo que dicen tus datos</h2><p class="sub">Cruzando ${nf(n)} publicaciones; cada una comparada con las de su época</p></div><button type="button" class="boton" data-ig="conclusiones">ver todo</button></div>
    <ul class="ig-claves">${top.map(h => `<li><span class="ig-fuerza f-${h.fuerza}">${IG_FUERZA[h.fuerza][1]}</span>${h.titulo}</li>`).join('')}</ul></div>`;
}
function igMini(lista, valor) {
  if (!lista.length) return `<div class="vacio-grande">${sinDatos('Nada en este periodo')}</div>`;
  return `<ol class="ig-mini">${lista.map(p => `<li><span class="ig-chip">${IG_TIPOS[p.tipo]}</span><span class="t">${p.enlace ? `<a href="${esc(p.enlace)}" target="_blank" rel="noopener">${esc(p.texto.slice(0, 90) || '(sin texto)')}</a>` : esc(p.texto.slice(0, 90) || '(sin texto)')}<small>${fechaCorta(p.fecha)}, ${igHora(p.fecha)} · ${IG_TEMAS[p.tema]}</small></span><b>${valor(p) ?? '–'}</b></li>`).join('')}</ol>`;
}
function igAvisos(r, act, porDia) {
  const av = [];
  const ult30 = igFeed(igRango('30'));
  const conocidos = ult30.filter(p => p.original != null);
  if (conocidos.length >= 5) {
    const orig = conocidos.filter(p => p.original).length / conocidos.length;
    if (orig < 0.6) av.push(['coral', `Solo el ${nf(orig * 100)} % de lo publicado en 30 días está marcado como original. Desde abril de 2026 Instagram deja de recomendar a las cuentas que sobre todo republican: edita cada meme (texto, montaje, reacción) antes de subirlo.`]);
    else av.push(['azul', `El ${nf(orig * 100)} % de lo de los últimos 30 días es original o editado: bien para seguir siendo recomendable.`]);
  } else if (ult30.length) av.push(['gris', 'Marca en la columna «original» qué memes son tuyos o editados: así el panel vigila el riesgo de que Instagram te trate como cuenta agregadora.']);
  if (porDia > 4) av.push(['coral', `Vas a ${nf(porDia, 1)} publicaciones al día en el feed. Por encima de 3 o 4, tus propias publicaciones compiten entre sí: mira «horarios.», apartado frecuencia.`]);
  const juntas = act.filter(p => p.hueco != null && p.hueco < 2).length;
  if (juntas >= 3) av.push(['coral', `${juntas} publicaciones salieron menos de 2 horas después de la anterior. Separa al menos 3 horas salvo noticia de última hora.`]);
  const est = ig.datos.estado;
  if (est?.token_caduca) { const d = (new Date(est.token_caduca) - new Date()) / 864e5; if (d < 10) av.push(['coral', `El permiso de la API caduca en ${nf(Math.max(0, d))} días. Renuévalo (pestaña «datos.»).`]); }
  if (est?.api_bloqueada) av.unshift(['coral', `Meta no deja leer las estadísticas desde el ${igFechaLarga(est.api_bloqueada.desde)} («${est.api_bloqueada.mensaje}»). Las cifras están paradas; se reintenta cada hora.`]);
  (est?.avisos || []).slice(0, 4).forEach(a => av.push(['gris', 'Sincronización: ' + a]));
  if (!av.length) av.push(['azul', 'Nada raro. Sigue así.']);
  return `<ul class="ig-avisos">${av.map(([c, t]) => `<li class="${c}">${esc(t)}</li>`).join('')}</ul>`;
}

// ------------------------------------------------------------ mejores huecos
function igPuntuacionHoras() {
  // Puntuación por (día, hora): rendimiento propio (alcance respecto a la mediana) + seguidores conectados + base del estudio.
  const posts = igFeed(igRango('90')).filter(p => p.alcance != null);
  const med = igMediana(posts.map(p => p.alcance)) || 1;
  const celdas = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => []));
  posts.forEach(p => celdas[igDia(p.fecha)][p.fecha.getHours()].push(p.alcance / med));
  const activos = ig.datos.audiencia?.activos;
  const maxAct = activos ? Math.max(1, ...activos.flat()) : 1;
  const peso = Math.min(1, posts.length / 60); // cuantos más datos propios, más pesan
  return Array.from({ length: 7 }, (_, d) => Array.from({ length: 24 }, (_, h) => {
    const base = Math.max(h >= 2 && h < 9 ? 0.1 : 0.45, ...IG_HUECOS_BASE.filter(b => b.dias.includes(d) && h + 0.5 >= b.ini && h < b.fin).map(b => b.peso));
    const act = activos ? activos[d][h] / maxAct : base;
    // Lo propio cuenta entero si esa hora tiene 2 publicaciones o más; si solo hay datos de las horas vecinas, a medias.
    const suyas = celdas[d][h], vecinos = [h - 1, h, h + 1].flatMap(x => celdas[d][(x + 24) % 24]);
    const propio = suyas.length >= 2 ? Math.min(2, igMediana(suyas)) / 2 : vecinos.length >= 2 ? Math.min(2, igMediana(vecinos)) / 2 : null;
    const w = suyas.length >= 2 ? peso : peso / 2;
    const previo = 0.5 * act + 0.5 * base;
    const s = (propio != null ? w * propio + (1 - w) * previo : previo) * (h >= 2 && h < 9 ? 0.3 : 1);
    return { s, n: suyas.length };
  }));
}
function igTarjetaHueco(clase = 'c12') {
  const p = igPuntuacionHoras(); const ahora = new Date();
  const proximos = [];
  for (let k = 1; k <= 36; k++) { const t = new Date(ahora.getTime() + k * 36e5); t.setMinutes(0, 0, 0); proximos.push({ t, s: p[igDia(t)][t.getHours()].s }); }
  const mejores = [...proximos].sort((a, b) => b.s - a.s).slice(0, 3).sort((a, b) => a.t - b.t);
  const dia = t => t.toDateString() === ahora.toDateString() ? 'hoy' : 'mañana';
  const fuente = ig.datos.posts.length >= 20 ? 'con tus datos y el estudio' : 'según el estudio (aún hay pocos datos tuyos)';
  return `<div class="tarjeta ${clase} ig-hueco"><div class="tarjeta-cab"><div><h2>Próximos huecos buenos</h2><p class="sub">${fuente}</p></div></div>
    <ol>${mejores.map(m => `<li><b>${dia(m.t)}, ${igHora(m.t)}</b><span>${IG_DIAS[igDia(m.t)]}</span><i style="width:${Math.round(m.s * 100)}%"></i></li>`).join('')}</ol>
    <p class="nota-tareas">Las noticias no esperan: si salta algo gordo, publica en la primera hora y luego vuelve a estos huecos.</p></div>`;
}

// ------------------------------------------------------------ directo: primeras horas de cada publicación
// Valor de una métrica a los «m» minutos, interpolando entre las dos fotos que lo rodean (null si aún no se ha llegado).
function igA(lista, k, m) {
  const ok = (lista || []).filter(x => x[k] != null);
  if (!ok.length || ok[ok.length - 1].min < m - 5) return null;
  const tras = ok.find(x => x.min >= m), antes = [...ok].reverse().find(x => x.min <= m);
  if (!antes) return tras.min - m <= 10 ? tras[k] : null;
  if (!tras || tras.min === antes.min) return antes[k];
  return antes[k] + (tras[k] - antes[k]) * (m - antes.min) / (tras.min - antes.min);
}
function igCurva(lista, k) {
  const pts = (lista || []).filter(x => x[k] != null);
  if (pts.length < 2) return `<div class="vacio-grande">${sinDatos(pts.length ? 'La curva aparece con la segunda foto, unos 10 minutos después' : 'La primera foto llega a los 10 minutos de publicar')}</div>`;
  const W = igW(520), H = 150, L = 44, B = 20, maxX = Math.max(60, pts[pts.length - 1].min), maxY = Math.max(1, ...pts.map(p => p[k]));
  const X = m => L + m / maxX * (W - L - 8), Y = v => 6 + (1 - v / maxY) * (H - B - 12);
  const linea = pts.map(p => `${X(p.min).toFixed(1)},${Y(p[k]).toFixed(1)}`).join(' ');
  const marcas = [60, 180, 360, 720, 1440, 2880].filter(m => m <= maxX);
  return `<div class="grafica-envoltura"><svg class="ig-linea" viewBox="0 0 ${W} ${H}" role="img" aria-label="Evolución durante las primeras horas">
    <line x1="${L}" x2="${W - 8}" y1="${Y(maxY)}" y2="${Y(maxY)}" class="reticula"/><text x="${L - 6}" y="${Y(maxY) + 4}" text-anchor="end" class="eje">${compacto(maxY)}</text>
    <line x1="${L}" x2="${W - 8}" y1="${H - B}" y2="${H - B}" class="reticula"/>
    ${marcas.map(m => `<line x1="${X(m)}" x2="${X(m)}" y1="6" y2="${H - B}" class="reticula" stroke-dasharray="2 3"/><text x="${X(m)}" y="${H - 5}" text-anchor="middle" class="eje">${m < 60 ? m + ' min' : m / 60 + ' h'}</text>`).join('')}
    <polygon points="${L},${H - B} ${linea} ${X(pts[pts.length - 1].min)},${H - B}" fill="var(--azul)" opacity=".12"/>
    <polyline points="${linea}" fill="none" stroke="var(--azul)" stroke-width="2" stroke-linejoin="round"/>
    ${pts.map(p => `<circle cx="${X(p.min)}" cy="${Y(p[k])}" r="3" fill="var(--azul)"><title>${p.min} min: ${nf(p[k])}</title></circle>`).join('')}
  </svg></div>`;
}
function igDirecto() {
  const el = document.getElementById('ig-directo');
  const ev = ig.datos.evolucion || {};
  const posts = ig.datos.posts.filter(p => ev[p.id]).sort((a, b) => b.fecha - a.fecha);
  const recientes = posts.filter(p => new Date() - p.fecha < 48 * 36e5);
  // Referencia: mediana a la primera hora de las publicaciones anteriores que ya pasaron de la hora.
  const base = (k, sin) => igMediana(posts.filter(p => p !== sin).map(p => igA(ev[p.id], k, 60)).filter(v => v != null));
  const comp = (v, b) => v == null || !b ? '' : `<span class="var ${v >= b ? 'sube' : 'baja'}" title="frente a la mediana de tus publicaciones a la hora">${v >= b ? '×' + nf(v / b, 1) : '−' + nf((1 - v / b) * 100) + ' %'}</span>`;
  const cifra = (etq, v, b, fmt = compacto) => `<div class="ig-dato"><span>${etq}</span><b>${v != null ? fmt(Math.round(v)) : '–'}</b>${comp(v, b)}</div>`;
  const tarjeta = p => {
    const bA = base('alcance', p), bE = base('compartidos', p), bM = base('meGusta', p), bS = base('seguidores', p);
    const l = ev[p.id], ult = l[l.length - 1], edad = Math.round((new Date() - p.fecha) / 6e4);
    const h1 = k => igA(l, k, 60);
    // Seguidores: los reels no dan «follows» por publicación; se usa lo que ha subido la cuenta desde la primera foto.
    const c0 = l.find(x => x.cuenta != null), cAhora = [...l].reverse().find(x => x.cuenta != null);
    const segCuenta = m => { const v = igA(l, 'cuenta', m); return c0 && v != null ? v - c0.cuenta : null; };
    const seg1 = h1('seguidores') ?? segCuenta(60), segAhora = ult.seguidores ?? (c0 && cAhora ? cAhora.cuenta - c0.cuenta : null);
    const m24 = igMultiplicador24(p.id), a1 = h1('alcance');
    const proy = edad < 1440 && m24 && a1 ? `<div class="ig-proyeccion">Va camino de unas <b>${compacto(Math.round(a1 * m24.mult))}</b> cuentas a las 24 h <small>(primera hora × ${nf(m24.mult, 1)}, la media de tus ${m24.n} anteriores)</small></div>` : '';
    const signo = v => v == null ? null : (v > 0 ? '+' : v < 0 ? '−' : '') + nf(Math.abs(Math.round(v)));
    const cifraTxt = (etq, v) => `<div class="ig-dato"><span>${etq}</span><b>${v ?? '–'}</b></div>`;
    return `<div class="tarjeta c12 ig-vivo"><div class="tarjeta-cab"><div><h2><span class="ig-pulso" aria-hidden="true"></span>${esc(p.texto.slice(0, 80) || '(sin texto)')}</h2>
      <p class="sub">${IG_TIPOS[p.tipo]}, publicada ${fechaCorta(p.fecha)} a las ${igHora(p.fecha)}, hace ${edad < 120 ? edad + ' min' : nf(edad / 60, 1) + ' h'}. ${l.length} ${l.length === 1 ? 'foto' : 'fotos'}; la última a los ${ult.min} min.</p></div>
      ${p.enlace ? `<a class="boton" href="${esc(p.enlace)}" target="_blank" rel="noopener" style="display:inline-flex;align-items:center;text-decoration:none;color:inherit">ver en Instagram</a>` : ''}</div>
      <div class="ig-vivo-cuerpo"><div>${igCurva(l, 'alcance')}</div>
      <div class="ig-datos"><h3>Primera hora</h3>${cifra('Alcance', h1('alcance'), bA)}${cifra('Envíos', h1('compartidos'), bE, nf)}${cifra('Me gusta', h1('meGusta'), bM, nf)}${h1('seguidores') != null ? cifra('Seguidores', h1('seguidores'), bS, nf) : cifraTxt('Seguidores (cuenta)', signo(seg1))}
      <h3>Ahora</h3>${cifra('Alcance', ult.alcance)}${cifra('Envíos', ult.compartidos, null, nf)}${cifra('Guardados', ult.guardados, null, nf)}${cifraTxt(ult.seguidores != null ? 'Seguidores' : 'Seguidores (cuenta)', signo(segAhora))}</div></div>${proy}</div>`;
  };
  const filas = posts.map(p => { const l = ev[p.id]; return `<tr><td>${fechaCorta(p.fecha)}, ${igHora(p.fecha)}</td><td>${IG_TIPOS[p.tipo]}</td><td class="titulo">${esc(p.texto.slice(0, 70) || '(sin texto)')}</td>
    ${['alcance', 'compartidos', 'meGusta', 'seguidores'].map(k => `<td class="num">${igA(l, k, 60) != null ? nf(Math.round(igA(l, k, 60))) : '–'}</td>`).join('')}<td class="num">${igA(l, 'alcance', 1440) != null ? compacto(Math.round(igA(l, 'alcance', 1440))) : '–'}</td></tr>`; }).join('');
  el.innerHTML = `<div class="rejilla">
    ${recientes.length ? recientes.map(tarjeta).join('') : `<div class="tarjeta c12 vacio-grande"><b>Ninguna publicación en sus primeras 48 horas</b>Cuando publiques, la primera foto de sus cifras llega a los 10 minutos: cada 10 minutos las 3 primeras horas, cada hora hasta las 24 y cada 3 horas hasta las 48. GitHub a veces retrasa unos minutos las fotos.</div>`}
    <div class="tarjeta c12"><div class="tarjeta-cab"><div><h2>Primeras horas de tus publicaciones</h2><p class="sub">Cifras a los 60 minutos (y alcance a las 24 h). La comparación «×» de arriba es contra la mediana de esta tabla.</p></div></div>
      ${posts.length ? `<div class="tabla-envoltura"><table class="datos"><thead><tr><th>Publicada</th><th>Formato</th><th>Texto</th><th class="num">Alcance 1 h</th><th class="num">Envíos 1 h</th><th class="num">Me gusta 1 h</th><th class="num">Seguid. 1 h</th><th class="num">Alcance 24 h</th></tr></thead><tbody>${filas}</tbody></table></div>` : `<div class="vacio-grande">${sinDatos('Se llena con cada publicación nueva desde hoy')}</div>`}</div>
  </div>`;
}

// ------------------------------------------------------------ conclusiones: las estadísticas, cruzadas entre sí
// Medida común: los me gusta. Instagram ya no da el alcance real de las publicaciones de hace más de unos 2 años
// (devuelve 5 o 20 cuentas en memes con 1.000 me gusta), pero los me gusta y guardados sí se conservan.
// Y como lo normal cambia mucho con los años, cada publicación se mide contra la mediana de las 30 del feed
// que la rodean: 100 % es «lo normal en su época».
function igIndices(posts) {
  const con = posts.filter(p => p.tipo !== 'historia' && p.meGusta != null);
  con.forEach((p, i) => {
    const vec = con.slice(Math.max(0, i - 15), i).concat(con.slice(i + 1, i + 16)).map(x => x.meGusta);
    const m = vec.length >= 6 ? igMediana(vec) : null;
    p.idx = m ? p.meGusta / m : null;
  });
}
// Probabilidad de que una publicación al azar del grupo A supere a una del grupo B (0,5 = sin diferencia).
const igGana = (a, b) => { if (!a.length || !b.length) return null; let s = 0; a.forEach(x => b.forEach(y => { s += x > y ? 1 : x === y ? 0.5 : 0; })); return s / (a.length * b.length); };
function igSpearman(xs, ys) {
  const rango = v => { const o = v.map((x, i) => [x, i]).sort((a, b) => a[0] - b[0]); const r = Array(v.length); let i = 0;
    while (i < o.length) { let j = i; while (j + 1 < o.length && o[j + 1][0] === o[i][0]) j++; for (let k = i; k <= j; k++) r[o[k][1]] = (i + j) / 2; i = j + 1; } return r; };
  const a = rango(xs), b = rango(ys), n = xs.length, m = (n - 1) / 2; let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) { num += (a[i] - m) * (b[i] - m); da += (a[i] - m) ** 2; db += (b[i] - m) ** 2; }
  return da && db ? num / Math.sqrt(da * db) : null;
}
const IG_FUERZA = { clara: ['clara', 'Conclusión clara'], indicio: ['indicio', 'Indicio'], nada: ['nada', 'Sin diferencia clara'], poco: ['poco', 'Pocos datos'] };
function igFuerza(gana, na, nb) {
  const d = gana == null ? 0 : Math.abs(gana - 0.5), n = Math.min(na, nb);
  return n >= 8 && d >= 0.15 ? 'clara' : n >= 5 && d >= 0.08 ? 'indicio' : n >= 8 ? 'nada' : 'poco';
}
function igFuerzaCorr(rho, n) { const r = Math.abs(rho ?? 0); return n >= 15 && r >= 0.3 ? 'clara' : n >= 10 && r >= 0.15 ? 'indicio' : n >= 15 ? 'nada' : 'poco'; }
// Agrupa, saca la mediana de cada grupo y compara el mejor con todos los demás.
function igComparar(posts, grupoDe, valor, nombres, minN = 5) {
  const g = {};
  posts.forEach(p => { const k = grupoDe(p), v = valor(p); if (k == null || v == null || !isFinite(v)) return; (g[k] ||= []).push(v); });
  const filas = Object.entries(g).filter(([, l]) => l.length >= minN).map(([k, l]) => ({ k, nombre: nombres?.[k] ?? k, n: l.length, med: igMediana(l), l })).sort((a, b) => b.med - a.med);
  if (filas.length < 2) return null;
  const mejor = filas[0], resto = filas.slice(1).flatMap(f => f.l), medResto = igMediana(resto);
  const gana = igGana(mejor.l, resto);
  return { filas, mejor, peor: filas[filas.length - 1], gana, fuerza: igFuerza(gana, mejor.n, resto.length), veces: medResto ? mejor.med / medResto : null, nResto: resto.length };
}
const igPctNormal = v => nf(v * 100) + ' %';
const igVeces = v => v >= 1.95 ? `${nf(v, 1)} veces` : `un ${nf((v - 1) * 100)} %`;
function igHallazgo(h) {
  if (!h) return '';
  const [clase, etq] = IG_FUERZA[h.fuerza];
  return `<div class="tarjeta ${h.ancho || 'c6'} ig-hallazgo f-${clase}"><div class="tarjeta-cab"><div><span class="ig-fuerza f-${clase}">${etq}</span><h2>${h.titulo}</h2><p class="sub">${h.detalle}</p></div></div>
    ${h.grafico || ''}${h.accion ? `<p class="ig-accion">${h.accion}</p>` : ''}</div>`;
}
const igBarrasGrupo = (c, fmt = igPctNormal) => igBarras(c.filas.map(f => ({ nombre: f.nombre, valor: f.med, detalle: `${f.n} publ.` })), fmt);

function igAnalizar(r) {
  const feed = ig.datos.posts.filter(p => p.tipo !== 'historia');
  const hace3 = Date.now() - 3 * 864e5;
  // Las de menos de 3 días aún están creciendo: no entran en las comparaciones.
  const base = feed.filter(p => igDentro(p.fecha, r) && p.fecha < hace3 && p.idx != null);
  const tasa = (p, k) => p.alcance >= 50 && p[k] != null ? p[k] / p.alcance : null;
  const H = {};
  const plural = { foto: 'fotos', carrusel: 'carruseles', reel: 'reels' };
  const sub = c => `Me gusta frente a lo normal en su época (mediana). ${c.mejor.nombre}: ${igPctNormal(c.mejor.med)} (${c.mejor.n} publ.); el resto: ${c.nResto} publ.`;
  const receta = [];
  const igual = c => c.fuerza === 'nada' && c.mejor.n >= 20 && c.nResto >= 20;

  // 1. Formato y alcance
  let c = igComparar(base, p => p.tipo, p => p.idx, { foto: 'Foto', carrusel: 'Carrusel', reel: 'Reel' });
  if (c) {
    const fuerte = ['clara', 'indicio'].includes(c.fuerza);
    H.formato = { fuerza: c.fuerza, titulo: fuerte ? `Los ${plural[c.mejor.k]} rinden ${igVeces(c.veces)} más que el resto` : 'El formato apenas cambia cómo rinde', detalle: sub(c), grafico: igBarrasGrupo(c),
      accion: fuerte ? `Si dudas entre formatos, tira de ${plural[c.mejor.k]}.` : '' };
    if (fuerte) receta.push(['Formato', plural[c.mejor.k], 'formato']);
    else if (igual(c)) receta.push(['Formato', 'cualquiera: rinden parecido. Reels si buscas gente nueva', 'formato']);
  }
  // 2. Formato y envíos
  c = igComparar(base, p => p.tipo, p => tasa(p, 'compartidos'), { foto: 'Foto', carrusel: 'Carrusel', reel: 'Reel' });
  if (c && c.mejor.med > 0) {
    const fuerte = ['clara', 'indicio'].includes(c.fuerza);
    H.envios = { fuerza: c.fuerza, titulo: fuerte ? `Los ${plural[c.mejor.k]} son lo que más se envía` : 'Todos los formatos se envían parecido', detalle: `Envíos por cada 100 cuentas alcanzadas (mediana; solo publicaciones con 50 de alcance o más).`, grafico: igBarrasGrupo(c, v => pct(v, 2)),
      accion: fuerte ? 'Los envíos son la señal que más reparte a quien no te sigue: lo que quieras que se haga viral, en este formato.' : '' };
  }
  // 2b. Formato y guardados (por cada me gusta: vale para todo el historial)
  c = igComparar(base.filter(p => p.meGusta >= 20 && p.guardados != null), p => p.tipo, p => p.guardados / p.meGusta, { foto: 'Foto', carrusel: 'Carrusel', reel: 'Reel' });
  if (c && c.mejor.med > 0) {
    const fuerte = ['clara', 'indicio'].includes(c.fuerza);
    H.guardados = { fuerza: c.fuerza, titulo: fuerte ? `Los ${plural[c.mejor.k]} son lo que más se guarda` : 'Todos los formatos se guardan parecido', detalle: 'Guardados por cada 100 me gusta (mediana). Guardar es señal de que algo merece volver a verse.', grafico: igBarrasGrupo(c, v => nf(v * 100, 1)),
      accion: fuerte && c.mejor.k === 'carrusel' ? 'Un carrusel recopilatorio a la semana («los mejores memes de…») aprovecha esto.' : '' };
  }
  // 3. Franja horaria
  const franja = p => { const h = p.fecha.getHours() < 6 ? p.fecha.getHours() + 24 : p.fecha.getHours(); const f = FRANJAS.find(([a, b]) => h >= a && h < b); return f ? f[2] + ' h' : null; };
  c = igComparar(base, franja, p => p.idx);
  if (c) {
    const fuerte = ['clara', 'indicio'].includes(c.fuerza);
    H.franja = { fuerza: c.fuerza, titulo: fuerte ? `Lo que publicas de ${c.mejor.nombre} rinde ${igVeces(c.veces)} más` : 'La hora del día no marca una gran diferencia', detalle: sub(c), grafico: igBarrasGrupo(c),
      accion: fuerte ? `Guarda tu mejor meme del día para la franja de ${c.mejor.nombre}.` : 'Prioriza la noticia: publica cuando salte, no esperes a una hora concreta.' };
    if (fuerte) receta.push(['Hora', c.mejor.nombre, 'franja']);
    else if (igual(c)) receta.push(['Hora', 'da igual: publica cuando tengas el meme (la noticia, al momento)', 'franja']);
  }
  // 4. Día de la semana
  c = igComparar(base, p => IG_DIAS[igDia(p.fecha)], p => p.idx);
  if (c) {
    const fuerte = ['clara', 'indicio'].includes(c.fuerza);
    H.dia = { fuerza: c.fuerza, titulo: fuerte ? `El ${c.mejor.nombre} es tu mejor día; el ${c.peor.nombre}, el peor` : 'El día de la semana importa poco', detalle: sub(c), grafico: igBarrasGrupo(c) };
    if (fuerte) receta.push(['Día', c.mejor.nombre, 'dia']);
    else if (igual(c)) receta.push(['Día', 'cualquiera: ninguno destaca', 'dia']);
  }
  // 5. Separación con la anterior
  c = igComparar(base.filter(p => p.hueco != null), p => p.hueco < 3 ? 'menos de 3 h' : p.hueco < 12 ? '3 a 12 h' : '12 h o más', p => p.idx);
  if (c) {
    const pegadas = c.filas.find(f => f.k === 'menos de 3 h');
    const castiga = pegadas && pegadas !== c.mejor && ['clara', 'indicio'].includes(c.fuerza);
    H.separacion = { fuerza: c.fuerza, titulo: castiga ? `Publicar menos de 3 h después de la anterior le quita alcance` : pegadas === c.mejor ? 'Pegar publicaciones no te ha penalizado' : 'La separación entre publicaciones no cambia mucho', detalle: 'Horas desde la publicación anterior del feed. ' + sub(c), grafico: igBarrasGrupo(c),
      accion: castiga ? 'Deja al menos 3 horas entre publicaciones: compiten por el mismo público.' : '' };
    if (castiga) receta.push(['Separación', 'al menos 3 h', 'separacion']);
  }
  // 6. Cuántas al día: alcance de cada una y del día entero
  const porDia = {}; feed.filter(p => igDentro(p.fecha, r)).forEach(p => (porDia[iso(p.fecha)] ||= []).push(p));
  const nDia = p => { const n = porDia[iso(p.fecha)]?.length || 1; return n >= 3 ? '3 o más' : String(n); };
  c = igComparar(base, nDia, p => p.idx, { 1: '1 al día', 2: '2 al día', '3 o más': '3 o más' });
  if (c) {
    const dias = {}; Object.values(porDia).forEach(l => { const ok = l.filter(p => p.idx != null && p.fecha < hace3); if (ok.length === l.length && ok.length) (dias[l.length >= 3 ? '3 o más' : String(l.length)] ||= []).push(ok.reduce((s, p) => s + p.idx, 0)); });
    const total = k => igMediana(dias[k] || []);
    const t1 = total('1'), t2 = total('2'), t3 = total('3 o más');
    const una = c.filas.find(f => f.k === '1'), dos = c.filas.find(f => f.k === '2');
    const tres = c.filas.find(f => f.k === '3 o más');
    let titulo = 'Publicar más veces al día no ha hundido cada publicación', accion = '';
    if (una && dos && dos.med < una.med * 0.85) {
      titulo = t2 && t1 && t2 > t1 * 1.2 ? 'Con 2 al día cada una rinde algo menos, pero el día suma más' : 'Con 2 al día cada publicación rinde bastante menos';
      accion = t2 && t1 && t2 > t1 * 1.2 ? 'Compensa: 2 al día te da más en total.' : 'Mejor una buena que dos flojas.';
      receta.push(['Al día', t2 && t1 && t2 > t1 * 1.2 ? '2 publicaciones' : '1 buena mejor que 2 flojas', 'frecuencia']);
    } else if (una && tres && tres.med >= una.med * 0.9 && t3 && t1 && t3 > t1 * 1.8) {
      titulo = 'Ni con 3 al día bajó cada publicación: el día entero suma mucho más';
      accion = `Tus datos aguantan de 2 a 3 al día: cada una rinde igual y el día suma ${nf(t3 / t1, 1)} veces más que con una.`;
      receta.push(['Al día', '2 o 3 publicaciones, separadas', 'frecuencia']);
    } else if (una && dos) { accion = 'Hay margen para subir a 2 al día.'; receta.push(['Al día', '2 publicaciones', 'frecuencia']); }
    H.frecuencia = { fuerza: c.fuerza, titulo, detalle: `Me gusta de cada publicación frente a lo normal, según cuántas salieron ese día. El día entero suma: 1 al día ${t1 != null ? igPctNormal(t1) : '–'}, 2 al día ${t2 != null ? igPctNormal(t2) : '–'}${t3 != null ? `, 3 o más ${igPctNormal(t3)}` : ''}.`, grafico: igBarrasGrupo(c), accion };
  }
  // 7. Hashtags
  c = igComparar(base, p => p.hashtags === 0 ? 'sin hashtags' : p.hashtags <= 3 ? '1 a 3' : p.hashtags <= 8 ? '4 a 8' : '9 o más', p => p.idx);
  if (c) {
    const fuerte = ['clara', 'indicio'].includes(c.fuerza);
    H.hashtags = { fuerza: c.fuerza, titulo: fuerte ? `${c.mejor.nombre === 'sin hashtags' ? 'Sin hashtags' : 'Con ' + c.mejor.nombre + ' hashtags'} rindes más que con ${c.peor.nombre === 'sin hashtags' ? 'ninguno' : c.peor.nombre}` : 'Los hashtags apenas cambian nada', detalle: sub(c), grafico: igBarrasGrupo(c),
      accion: fuerte ? '' : 'No pierdas tiempo con listas largas de hashtags: 3 a 5 relevantes bastan.' };
    if (fuerte) receta.push(['Hashtags', c.mejor.nombre === 'sin hashtags' ? `pocos o ninguno; con ${c.peor.nombre} rindes menos` : c.mejor.nombre, 'hashtags']);
  }
  // 8. Tema
  c = igComparar(base, p => p.tema, p => p.idx, IG_TEMAS);
  if (c) {
    const fuerte = ['clara', 'indicio'].includes(c.fuerza);
    H.tema = { fuerza: c.fuerza, titulo: fuerte ? `${c.mejor.nombre} es el tema que mejor funciona` : 'Ningún tema destaca claramente', detalle: 'El tema se adivina por palabras del texto, así que es aproximado. ' + sub(c), grafico: igBarrasGrupo(c) };
    if (fuerte) receta.push(['Tema', c.mejor.nombre.toLowerCase(), 'tema']);
  }
  // 9. Volver tras un parón
  c = igComparar(base.filter(p => p.hueco != null), p => p.hueco > 168 ? 'tras más de una semana parado' : p.hueco <= 48 ? 'con ritmo (2 días o menos)' : null, p => p.idx);
  if (c) {
    const paron = c.filas.find(f => f.k.startsWith('tras'));
    const cae = paron && paron !== c.mejor && ['clara', 'indicio'].includes(c.fuerza);
    H.paron = { fuerza: c.fuerza, titulo: cae ? 'Después de un parón, rindes menos' : 'Los parones no te han penalizado', detalle: sub(c), grafico: igBarrasGrupo(c),
      accion: cae ? 'La constancia paga: mejor 1 al día siempre que 5 un día y nada en una semana.' : '' };
    if (cae) receta.push(['Constancia', 'sin parones de más de una semana', 'paron']);
  }
  // 10. Historias el mismo día
  const conHist = new Set(ig.datos.posts.filter(p => p.tipo === 'historia').map(p => iso(p.fecha)));
  if (conHist.size) {
    c = igComparar(base, p => conHist.has(iso(p.fecha)) ? 'con historias ese día' : 'sin historias ese día', p => p.idx);
    if (c) {
      const ayudan = c.mejor.k.startsWith('con') && ['clara', 'indicio'].includes(c.fuerza);
      H.historias = { fuerza: c.fuerza, titulo: ayudan ? `Los días con historias, el feed rinde ${igVeces(c.veces)} más` : 'Las historias no cambian cómo rinde el feed', detalle: sub(c), grafico: igBarrasGrupo(c),
        accion: ayudan ? 'Sube al menos una historia los días que publiques (avisando del meme nuevo).' : '' };
      if (ayudan) receta.push(['Historias', 'al menos una cada día que publiques', 'historias']);
    }
  }
  // 11. Relaciones entre métricas
  const corr = (xs, ys) => xs.length >= 6 ? igSpearman(xs, ys) : null;
  const okEnv = base.filter(p => tasa(p, 'compartidos') != null);
  const rhoEnv = corr(okEnv.map(p => tasa(p, 'compartidos')), okEnv.map(p => p.idx));
  if (rhoEnv != null) {
    const f = igFuerzaCorr(rhoEnv, okEnv.length);
    H.envioAlcance = { fuerza: f, titulo: rhoEnv > 0.15 ? 'Lo que más se envía es lo que mejor rinde' : rhoEnv < -0.15 ? 'En tu cuenta, que te envíen y rendir no van de la mano' : 'Los envíos y el rendimiento van por libre', detalle: `Relación entre envíos por alcance y me gusta frente a lo normal: ${nf(rhoEnv, 2)} (de −1 a 1; solo publicaciones con alcance fiable, ${okEnv.length}).`,
      accion: rhoEnv > 0.15 ? 'Antes de publicar pregúntate: «¿esto se lo mandaría a alguien?». Si no, retócalo.' : '' };
  }
  const okSeg = base.filter(p => tasa(p, 'compartidos') != null && tasa(p, 'seguidores') != null);
  const rhoSeg = corr(okSeg.map(p => tasa(p, 'compartidos')), okSeg.map(p => tasa(p, 'seguidores')));
  if (rhoSeg != null) {
    const f = igFuerzaCorr(rhoSeg, okSeg.length);
    H.envioSeguidores = { fuerza: f, titulo: rhoSeg > 0.15 ? 'Las publicaciones que se envían más te traen más seguidores' : 'Los envíos no se convierten en seguidores', detalle: `Relación entre envíos y seguidores ganados, los dos por alcance: ${nf(rhoSeg, 2)} (${okSeg.length} publ.).`,
      accion: rhoSeg > 0.15 ? '' : 'Te envían, pero no te siguen: pon tu @ en el meme o termina con algo que invite a seguirte (serie, «parte 2»).' };
  }
  // 12. Tendencia: las 10 últimas frente a las 10 anteriores (me gusta tal cual)
  const ultimas = feed.filter(p => igDentro(p.fecha, r) && p.meGusta != null && p.fecha < hace3);
  if (ultimas.length >= 12) {
    const a = ultimas.slice(-10), b = ultimas.slice(-20, -10);
    const ma = igMediana(a.map(p => p.meGusta)), mb = igMediana(b.map(p => p.meGusta)), g = igGana(a.map(p => p.meGusta), b.map(p => p.meGusta));
    const f = igFuerza(g, a.length, b.length);
    const duda = !['clara', 'indicio'].includes(f) ? ', aunque aún puede ser casualidad' : '';
    H.tendencia = { fuerza: f, ancho: 'c6', titulo: (ma > mb * 1.1 ? `Vas a más: las 10 últimas tienen ${igVeces(ma / mb)} más me gusta` : ma < mb * 0.9 ? `Vas a menos: las 10 últimas tienen un ${nf((1 - ma / mb) * 100)} % menos de me gusta` : 'Estable: las 10 últimas rinden como las 10 anteriores') + (Math.abs(ma / mb - 1) > 0.1 ? duda : ''),
      detalle: `Me gusta medianos: ${compacto(ma)} (desde ${fechaCorta(a[0].fecha)} ${a[0].fecha.getFullYear()}) frente a ${compacto(mb)} (desde ${fechaCorta(b[0].fecha)} ${b[0].fecha.getFullYear()}).` };
  }
  // 13. Primera hora → 24 horas (solo con publicaciones seguidas en directo)
  const ev = ig.datos.evolucion || {};
  const pares = Object.entries(ev).map(([id, l]) => ({ id, h1: igA(l, 'alcance', 60), h24: igA(l, 'alcance', 1440) })).filter(x => x.h1 && x.h24);
  if (pares.length) {
    const mult = igMediana(pares.map(x => x.h24 / x.h1));
    H.primeraHora = { fuerza: pares.length >= 8 ? 'clara' : pares.length >= 4 ? 'indicio' : 'poco', titulo: `A las 24 h llegas ${nf(mult, 1)} veces lo de la primera hora`, detalle: `Mediana de ${pares.length} publicaciones seguidas en directo. Con esto «directo.» calcula hacia dónde va cada publicación nueva.` };
  }
  return { H, receta, n: base.length, desde: base[0]?.fecha, hasta: base[base.length - 1]?.fecha };
}
// Multiplicador de la primera hora a las 24 h, de las publicaciones anteriores (para la proyección en «directo.»).
function igMultiplicador24(sin) {
  const ev = ig.datos.evolucion || {};
  const v = Object.entries(ev).filter(([id]) => id !== sin).map(([, l]) => { const a = igA(l, 'alcance', 60), b = igA(l, 'alcance', 1440); return a && b ? b / a : null; }).filter(Boolean);
  return v.length >= 2 ? { mult: igMediana(v), n: v.length } : null;
}

function igConclusiones(r) {
  const el = document.getElementById('ig-conclusiones');
  if (!ig.datos.posts.length) { el.innerHTML = `<div class="rejilla">${igVacio()}</div>`; return; }
  const { H, receta, n, desde, hasta } = igAnalizar(r);
  if (n < 10) { el.innerHTML = `<div class="rejilla"><div class="tarjeta c12 vacio-grande"><b>Hacen falta más publicaciones en este periodo</b>Con ${n} publicaciones con alcance no se puede sacar nada fiable. Prueba con «desde el principio».</div></div>`; return; }
  const orden = ['formato', 'envios', 'guardados', 'franja', 'dia', 'frecuencia', 'separacion', 'hashtags', 'tema', 'paron', 'historias', 'envioAlcance', 'envioSeguidores', 'tendencia', 'primeraHora'];
  const peso = { clara: 0, indicio: 1, nada: 2, poco: 3 };
  const lista = orden.filter(k => H[k]).sort((a, b) => peso[H[a].fuerza] - peso[H[b].fuerza]);
  el.innerHTML = `<div class="rejilla">
    <div class="tarjeta c12 oscura ig-receta"><div class="tarjeta-cab"><div><h2>Tu receta, según tus datos</h2><p class="sub">${nf(n)} publicaciones del feed, de ${fechaCorta(desde)} ${desde.getFullYear()} a ${fechaCorta(hasta)} ${hasta.getFullYear()}. Cada una se compara con las de su misma época.</p></div></div>
      ${receta.length ? `<dl>${receta.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` : '<p>Todavía nada destaca con claridad: sigue publicando y mira esta pestaña cada semana.</p>'}</div>
    ${lista.map(k => igHallazgo(H[k])).join('')}
    <div class="tarjeta c12 ig-estudio"><h2>Cómo leer esto</h2>
      <ul><li><b>Se mide con los me gusta</b>: Instagram ya no da el alcance real de las publicaciones de hace más de unos 2 años, pero los me gusta y guardados sí. Cuando haya bastantes publicaciones nuevas, los envíos y el alcance irán ganando peso.</li>
      <li><b>100 %</b> es lo normal para una publicación de su época: la mediana de me gusta de las 30 publicaciones que la rodean. Así 2021 y 2025 se pueden comparar.</li>
      <li><b>Conclusión clara</b>: el grupo ganador supera al resto en al menos el 65 % de los cruces, con 8 publicaciones o más en cada lado. <b>Indicio</b>: en el 58 %, con 5 o más. Lo demás puede ser casualidad.</li>
      <li>Las publicaciones de menos de 3 días no cuentan: aún están creciendo.</li>
      <li>Que dos cosas vayan juntas no prueba que una cause la otra: por ejemplo, si los reels coinciden con tu mejor época, parte del efecto es la época (por eso se compara con las vecinas).</li></ul></div>
  </div>`;
}

// ------------------------------------------------------------ publicaciones
function igPublicaciones(r) {
  const el = document.getElementById('ig-publicaciones');
  if (!ig.datos.posts.length) { el.innerHTML = `<div class="rejilla">${igVacio()}</div>`; return; }
  const f = ig.filtro;
  const lista = ig.datos.posts.filter(p => igDentro(p.fecha, r) && (f.tipo === 'todos' || p.tipo === f.tipo) && (f.tema === 'todos' || p.tema === f.tema) && (!f.q || (p.texto + ' ' + p.notas).toLowerCase().includes(f.q.toLowerCase())));
  const { campo, dir } = ig.orden; const s = dir === 'descending' ? -1 : 1;
  const val = p => campo === 'fecha' ? +p.fecha : campo === 'envios' ? (p.alcance ? p.compartidos / p.alcance : -1) : campo === 'er' ? (p.alcance ? p.interacciones / p.alcance : -1) : (p[campo] ?? -1);
  lista.sort((a, b) => (val(a) - val(b)) * s);
  const med = igMediana(lista.map(p => p.alcance));
  const th = (k, etq, num) => `<th scope="col" class="${num ? 'num' : ''}"${campo === k ? ` aria-sort="${dir}"` : ''}><button type="button" data-ig-orden="${k}">${etq}</button></th>`;
  const opc = (o, sel) => Object.entries(o).map(([k, v]) => `<option value="${k}"${k === sel ? ' selected' : ''}>${v}</option>`).join('');
  const celda = v => `<td class="num">${v != null ? nf(v) : '–'}</td>`;
  el.innerHTML = `<div class="tarjeta">
    <div class="ig-filtros">
      <label class="vh" for="ig-f-tipo">Formato</label><select class="control" id="ig-f-tipo"><option value="todos">todos los formatos</option>${opc(IG_TIPOS, f.tipo)}</select>
      <label class="vh" for="ig-f-tema">Tema</label><select class="control" id="ig-f-tema"><option value="todos">todos los temas</option>${opc(IG_TEMAS, f.tema)}</select>
      <label class="vh" for="ig-f-q">Buscar</label><input class="control ig-buscar" id="ig-f-q" type="search" placeholder="buscar en el texto" value="${esc(f.q)}">
      ${igMovil() ? `<label class="vh" for="ig-orden-movil">Ordenar</label><select class="control" id="ig-orden-movil">${[['fecha', 'más recientes'], ['alcance', 'más alcance'], ['visualizaciones', 'más visualizaciones'], ['meGusta', 'más me gusta'], ['compartidos', 'más envíos'], ['envios', 'más envíos por alcance'], ['er', 'más interacción por alcance']].map(([k, e]) => `<option value="${k}"${k === ig.orden.campo ? ' selected' : ''}>${e}</option>`).join('')}</select>` : ''}
      <span class="ig-cuenta">${nf(lista.length)} publicaciones${med != null ? `, alcance mediano ${compacto(med)}` : ''}</span>
      <button type="button" class="boton" id="ig-exportar">descargar CSV</button>
    </div>
    ${igMovil() ? igListaMovil(lista, med) : `<div class="tabla-envoltura"><table class="datos ig-tabla"><caption class="vh">Publicaciones de Instagram</caption>
      <thead><tr>${th('fecha', 'Fecha')}<th scope="col">Formato</th><th scope="col">Tema</th><th scope="col">Texto</th>${th('visualizaciones', 'Visualiz.', 1)}${th('alcance', 'Alcance', 1)}${th('meGusta', 'Me gusta', 1)}${th('comentarios', 'Coment.', 1)}${th('compartidos', 'Envíos', 1)}${th('guardados', 'Guard.', 1)}${th('seguidores', 'Seguid.', 1)}${th('envios', 'Env./alc.', 1)}${th('er', 'Inter./alc.', 1)}</tr></thead>
      <tbody>${lista.map(p => { const idx = med && p.alcance != null ? p.alcance / med : null; return `<tr class="${idx == null ? '' : idx >= 1.5 ? 'en-alza' : idx < 0.6 ? 'revisar' : ''}">
        <td>${fechaCorta(p.fecha)} ${p.fecha.getFullYear() !== new Date().getFullYear() ? p.fecha.getFullYear() : ''}<small class="ig-sub">${IG_DIAS[igDia(p.fecha)].slice(0, 3)}, ${igHora(p.fecha)}</small></td>
        <td>${IG_TIPOS[p.tipo]}${p.original === false ? '<small class="ig-sub">no original</small>' : ''}</td><td>${IG_TEMAS[p.tema]}</td>
        <td class="titulo">${p.enlace ? `<a href="${esc(p.enlace)}" target="_blank" rel="noopener">${esc(p.texto.slice(0, 110) || '(sin texto)')}</a>` : esc(p.texto.slice(0, 110) || '(sin texto)')}</td>
        ${celda(p.visualizaciones)}${celda(p.alcance)}${celda(p.meGusta)}${celda(p.comentarios)}${celda(p.compartidos)}${celda(p.guardados)}${celda(p.seguidores)}
        <td class="num">${p.alcance ? pct(p.compartidos / p.alcance, 2) ?? '–' : '–'}</td><td class="num">${p.alcance ? pct(p.interacciones / p.alcance) ?? '–' : '–'}</td></tr>`; }).join('')}</tbody></table></div>`}
    <p class="nota-tareas">Fila azul: más de 1,5 veces el alcance mediano del periodo. Fila coral: menos de 0,6 veces.</p></div>`;
}
function igListaMovil(lista, med) {
  if (!lista.length) return `<div class="vacio-grande">${sinDatos('Nada con estos filtros')}</div>`;
  const c = (etq, v) => `<span>${etq}<b>${v ?? '–'}</b></span>`;
  // Con cientos de publicaciones el móvil se atasca: se pintan las 150 primeras.
  return `<ul class="ig-lista">${lista.slice(0, 150).map(p => { const idx = med && p.alcance != null ? p.alcance / med : null; const t = esc(p.texto.slice(0, 120) || '(sin texto)');
    return `<li class="${idx == null ? '' : idx >= 1.5 ? 'en-alza' : idx < 0.6 ? 'revisar' : ''}"><div class="t">${p.enlace ? `<a href="${esc(p.enlace)}" target="_blank" rel="noopener">${t}</a>` : t}</div>
      <div class="m">${fechaCorta(p.fecha)} ${p.fecha.getFullYear()}, ${IG_DIAS[igDia(p.fecha)].slice(0, 3)} ${igHora(p.fecha)} · ${IG_TIPOS[p.tipo]} · ${IG_TEMAS[p.tema]}</div>
      <div class="cifras">${c('Alcance', p.alcance != null ? compacto(p.alcance) : null)}${c('Me gusta', p.meGusta != null ? compacto(p.meGusta) : null)}${c('Envíos', p.compartidos != null ? nf(p.compartidos) : null)}${c('Env./alc.', p.alcance ? pct(p.compartidos / p.alcance, 1) : null)}</div></li>`; }).join('')}</ul>
    ${lista.length > 150 ? `<p class="nota-tareas">Se ven las 150 primeras de ${nf(lista.length)}. Filtra o busca para ver otras.</p>` : ''}`;
}
function igExportar() {
  const cols = ['id', 'fecha', 'tipo', 'tema', 'original', 'texto', 'enlace', 'visualizaciones', 'alcance', 'me_gusta', 'comentarios', 'compartidos', 'guardados', 'seguidores_ganados', 'visitas_perfil', 'tiempo_medio_s', 'notas'];
  const k = { me_gusta: 'meGusta', seguidores_ganados: 'seguidores', visitas_perfil: 'perfil', tiempo_medio_s: 'tiempoMedio' };
  const q = v => /[",\n]/.test(String(v ?? '')) ? `"${String(v).replace(/"/g, '""')}"` : (v ?? '');
  const filas = ig.datos.posts.map(p => cols.map(c => c === 'fecha' ? `${iso(p.fecha)} ${igHora(p.fecha)}` : c === 'original' ? (p.original == null ? '' : p.original ? 'si' : 'no') : q(p[k[c] || c])).join(','));
  igDescargar('publicaciones.csv', [cols.join(','), ...filas].join('\n'));
}
function igDescargar(nombre, texto) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([texto], { type: 'text/csv;charset=utf-8' })); a.download = nombre; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); }

// ------------------------------------------------------------ horarios
function igMapa(matriz, fmt, titulo) {
  const max = Math.max(1e-9, ...matriz.flat().map(c => c.v ?? 0));
  return `<div class="ig-mapa" role="table" aria-label="${esc(titulo)}">
    <div class="ig-mapa-fila cab" role="row"><span role="columnheader"></span>${Array.from({ length: 24 }, (_, h) => `<span role="columnheader">${h % 3 === 0 ? h : ''}</span>`).join('')}</div>
    ${matriz.map((fila, d) => `<div class="ig-mapa-fila" role="row"><span role="rowheader">${IG_DIAS[d].slice(0, 3)}</span>${fila.map((c, h) => {
      const p = c.v == null ? 0 : Math.round(c.v / max * 100);
      return `<span role="cell" class="${c.v == null ? 'nada' : ''}${c.poco ? ' poco' : ''}" style="--p:${p}%" title="${IG_DIAS[d]}, ${h}:00–${h + 1}:00${c.v != null ? ': ' + fmt(c.v) : ''}${c.n != null ? ` (${c.n} publ.)` : ''}"></span>`; }).join('')}</div>`).join('')}
  </div>`;
}
function igHorarios(r) {
  const el = document.getElementById('ig-horarios');
  const posts = igFeed(r);
  const m = IG_METRICAS[ig.metricaMapa];
  const valor = p => ig.metricaMapa === 'envios' ? (p.alcance ? p.compartidos / p.alcance : null) : ig.metricaMapa === 'guardados' ? (p.alcance ? p.guardados / p.alcance : null) : ig.metricaMapa === 'interaccion' ? (p.alcance ? p.interacciones / p.alcance : null) : p[ig.metricaMapa];
  const celdas = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => []));
  posts.forEach(p => { const v = valor(p); if (v != null) celdas[igDia(p.fecha)][p.fecha.getHours()].push(v); });
  const matriz = celdas.map(f => f.map(c => ({ v: c.length ? igMediana(c) : null, n: c.length, poco: c.length === 1 })));
  const act = ig.datos.audiencia?.activos;
  const puntos = igPuntuacionHoras();
  // Ranking de franjas de una hora (de toda la semana) por la puntuación combinada.
  const ranking = [];
  puntos.forEach((f, d) => f.forEach((c, h) => ranking.push({ d, h, s: c.s, n: c.n })));
  ranking.sort((a, b) => b.s - a.s);
  // Por franjas del día (sin día de la semana).
  const franjas = FRANJAS.map(([a, b, etq]) => { const vs = posts.filter(p => { const h = p.fecha.getHours() < 6 ? p.fecha.getHours() + 24 : p.fecha.getHours(); return h >= a && h < b; }); return { nombre: etq + ' h', valor: igMediana(vs.map(valor)), detalle: `${vs.length} publ.` }; });
  // Frecuencia: publicaciones ese día frente al alcance medio por publicación y total del día.
  const porDia = {};
  posts.forEach(p => { const k = iso(p.fecha); (porDia[k] ||= []).push(p); });
  const grupos = {}; Object.values(porDia).forEach(l => { const n = Math.min(5, l.length); (grupos[n] ||= []).push(l); });
  const frec = [1, 2, 3, 4, 5].map(n => { const ds = grupos[n] || []; return { n, dias: ds.length, porPub: igMediana(ds.flatMap(l => l.map(p => p.alcance))), total: igMediana(ds.map(l => igSuma(l, 'alcance'))) }; });
  const huecos = [[0, 1, 'menos de 1 h'], [1, 3, '1 a 3 h'], [3, 6, '3 a 6 h'], [6, 12, '6 a 12 h'], [12, 1e9, 'más de 12 h']].map(([a, b, etq]) => { const vs = posts.filter(p => p.hueco != null && p.hueco >= a && p.hueco < b); return { nombre: etq, valor: igMediana(vs.map(p => p.alcance)), detalle: `${vs.length} publ.` }; });
  const opc = Object.entries(IG_METRICAS).map(([k, v]) => `<option value="${k}"${k === ig.metricaMapa ? ' selected' : ''}>${v.etq}</option>`).join('');
  el.innerHTML = `<div class="rejilla">
    <div class="tarjeta c8"><div class="tarjeta-cab"><div><h2>Cuándo rinde lo que publicas</h2><p class="sub">Mediana por día y hora de publicación (hora de Madrid). Las celdas rayadas tienen una sola publicación.</p></div>
      <label class="vh" for="ig-mapa-metrica">Métrica</label><select class="control" id="ig-mapa-metrica">${opc}</select></div>
      ${posts.length ? igMapa(matriz, m.fmt, 'Rendimiento por día y hora') : `<div class="vacio-grande">${sinDatos()}</div>`}</div>
    <div class="tarjeta c4"><div class="tarjeta-cab"><div><h2>Mejores huecos de la semana</h2><p class="sub">${posts.length >= 20 ? 'Tus resultados, los seguidores conectados y el estudio' : 'Aún pesa más el estudio que tus datos'}</p></div></div>
      <ol class="ig-ranking">${ranking.slice(0, 10).map(x => `<li><b>${IG_DIAS[x.d]}</b> ${igFmtHora(x.h)}–${igFmtHora(x.h + 1)}<span>${x.n ? x.n + ' publ.' : ''}</span></li>`).join('')}</ol></div>
    <div class="tarjeta c8"><div class="tarjeta-cab"><div><h2>Cuándo están conectados tus seguidores</h2><p class="sub">Media de seguidores en línea por hora (API de Instagram, últimos 30 días)</p></div></div>
      ${act ? igMapa(act.map(f => f.map(v => ({ v }))), v => nf(v) + ' en línea', 'Seguidores en línea') : `<div class="vacio-grande">${sinDatos('Llega con la API (online_followers). Con el CSV de Meta no viene.')}</div>`}</div>
    <div class="tarjeta c4"><div class="tarjeta-cab"><div><h2>Por franja</h2><p class="sub">${m.etq}, mediana</p></div></div>${igBarras(franjas, v => m.fmt(v) ?? '–')}</div>
    <div class="tarjeta c6"><div class="tarjeta-cab"><div><h2>¿Cuántas al día?</h2><p class="sub">Días agrupados por cuántas publicaste. Alcance mediano por publicación y del día entero.</p></div></div>
      <div class="tabla-envoltura"><table class="datos"><thead><tr><th>Publicaciones ese día</th><th class="num">Días</th><th class="num">Alcance por publ.</th><th class="num">Alcance del día</th></tr></thead>
      <tbody>${frec.map(f => `<tr><td>${f.n === 5 ? '5 o más' : f.n}</td><td class="num">${f.dias}</td><td class="num">${f.porPub != null ? compacto(f.porPub) : '–'}</td><td class="num">${f.total != null ? compacto(f.total) : '–'}</td></tr>`).join('')}</tbody></table></div>
      <p class="nota-tareas">Si el alcance por publicación cae mucho al subir de 2 a 3 y el del día apenas sube, la tercera sobra. Si el del día sigue subiendo, publica más.</p></div>
    <div class="tarjeta c6"><div class="tarjeta-cab"><div><h2>Separación entre publicaciones</h2><p class="sub">Alcance mediano según las horas desde la anterior</p></div></div>${igBarras(huecos, v => compacto(v) ?? '–')}</div>
  </div>`;
}

// ------------------------------------------------------------ formatos y temas
function igGrupo(posts, clave, nombres) {
  const g = {}; posts.forEach(p => (g[p[clave]] ||= []).push(p));
  return Object.entries(g).map(([k, l]) => ({ k, nombre: nombres ? nombres[k] ?? k : k, n: l.length, alc: igMediana(l.map(p => p.alcance)), env: igRatio(l, 'compartidos'), gua: igRatio(l, 'guardados'), er: igRatio(l, 'interacciones'), seg: igSuma(l, 'seguidores') })).sort((a, b) => (b.alc ?? 0) - (a.alc ?? 0));
}
function igTablaGrupo(filas, titulo) {
  if (!filas.length) return `<div class="vacio-grande">${sinDatos()}</div>`;
  return `<div class="tabla-envoltura"><table class="datos"><caption class="vh">${titulo}</caption><thead><tr><th></th><th class="num">Publ.</th><th class="num">Alcance mediano</th><th class="num">Env./alc.</th><th class="num">Guard./alc.</th><th class="num">Inter./alc.</th><th class="num">Seguid.</th></tr></thead>
    <tbody>${filas.map(f => `<tr><td>${esc(f.nombre)}</td><td class="num">${f.n}</td><td class="num">${f.alc != null ? compacto(f.alc) : '–'}</td><td class="num">${pct(f.env, 2) ?? '–'}</td><td class="num">${pct(f.gua, 2) ?? '–'}</td><td class="num">${pct(f.er) ?? '–'}</td><td class="num">${f.seg != null ? nf(f.seg) : '–'}</td></tr>`).join('')}</tbody></table></div>`;
}
function igContenido(r) {
  const el = document.getElementById('ig-contenido');
  const posts = igFeed(r);
  if (!posts.length) { el.innerHTML = `<div class="rejilla">${igVacio()}</div>`; return; }
  const orig = igGrupo(posts.map(p => ({ ...p, o: p.original == null ? 'sin marcar' : p.original ? 'original o editado' : 'republicado tal cual' })), 'o');
  const tags = igGrupo(posts.map(p => ({ ...p, h: p.hashtags === 0 ? 'sin hashtags' : p.hashtags <= 3 ? '1 a 3' : p.hashtags <= 8 ? '4 a 8' : 'más de 8' })), 'h');
  const largo = igGrupo(posts.map(p => ({ ...p, l: p.texto.length < 40 ? 'texto corto (menos de 40)' : p.texto.length < 150 ? 'medio (40 a 150)' : 'largo (más de 150)' })), 'l');
  const reels = posts.filter(p => p.tipo === 'reel' && p.tiempoMedio != null);
  el.innerHTML = `<div class="rejilla">
    <div class="tarjeta c6"><div class="tarjeta-cab"><div><h2>Por formato</h2><p class="sub">Reels para llegar a gente nueva; fotos y carruseles para que te envíen y guarden</p></div></div>${igTablaGrupo(igGrupo(posts, 'tipo', IG_TIPOS), 'Por formato')}</div>
    <div class="tarjeta c6"><div class="tarjeta-cab"><div><h2>Por tema</h2><p class="sub">Se asigna solo por palabras del texto; corrígelo en publicaciones.csv</p></div></div>${igTablaGrupo(igGrupo(posts, 'tema', IG_TEMAS), 'Por tema')}</div>
    <div class="tarjeta c4"><div class="tarjeta-cab"><div><h2>Original o republicado</h2><p class="sub">Clave desde el cambio de abril de 2026</p></div></div>${igTablaGrupo(orig, 'Originalidad')}</div>
    <div class="tarjeta c4"><div class="tarjeta-cab"><div><h2>Hashtags</h2><p class="sub">Cuántos lleva el texto</p></div></div>${igTablaGrupo(tags, 'Hashtags')}</div>
    <div class="tarjeta c4"><div class="tarjeta-cab"><div><h2>Largo del texto</h2><p class="sub">Caracteres del pie</p></div></div>${igTablaGrupo(largo, 'Largo del texto')}</div>
    <div class="tarjeta c12"><div class="tarjeta-cab"><div><h2>Reels: retención</h2><p class="sub">Tiempo medio visto frente a la duración (solo con la API)</p></div></div>
      ${reels.length ? igBarras(reels.slice(-12).reverse().map(p => ({ nombre: p.texto.slice(0, 40) || '(sin texto)', detalle: `${fechaCorta(p.fecha)}${p.duracion ? `, dura ${nf(p.duracion)} s` : ''}`, valor: p.tiempoMedio })), v => nf(v, 1) + ' s') : `<div class="vacio-grande">${sinDatos('Sin reels con tiempo de visionado en este periodo')}</div>`}</div>
  </div>`;
}

// ------------------------------------------------------------ crecimiento
function igCrecimiento(r) {
  const el = document.getElementById('ig-crecimiento');
  const c = ig.datos.cuenta.filter(x => igDentro(x.fecha, r));
  if (!c.length && !ig.datos.posts.length) { el.innerHTML = `<div class="rejilla">${igVacio()}</div>`; return; }
  const serie = k => c.filter(x => x[k] != null).map(x => ({ x: x.fecha, y: x[k] }));
  const altas = igSuma(c, 'altas'), bajas = igSuma(c, 'bajas');
  const posts = igFeed(r).filter(p => p.seguidores != null).sort((a, b) => b.seguidores - a.seguidores).slice(0, 6);
  el.innerHTML = `<div class="rejilla">
    ${igKpi('Altas', altas != null ? nf(altas) : null, '', '')}
    ${igKpi('Bajas', bajas != null ? nf(bajas) : null, altas ? `<span class="extra">${pct(bajas / altas, 0)} de las altas</span>` : '', bajas && altas && bajas / altas > 0.5 ? 'atencion' : '')}
    ${igKpi('Visitas al perfil', igSuma(c, 'perfil') != null ? compacto(igSuma(c, 'perfil')) : null)}
    ${igKpi('Toques en el enlace', igSuma(c, 'enlace') != null ? nf(igSuma(c, 'enlace')) : null)}
    <div class="tarjeta c6"><div class="tarjeta-cab"><div><h2>Seguidores</h2><p class="sub">Total por día</p></div></div>${igLinea(serie('seguidores'), nf)}</div>
    <div class="tarjeta c6"><div class="tarjeta-cab"><div><h2>Altas y bajas por día</h2><p class="sub">Naranja, altas; rojo, bajas</p></div></div>${igColumnas(c)}</div>
    <div class="tarjeta c6"><div class="tarjeta-cab"><div><h2>Alcance diario</h2><p class="sub">Cuentas distintas que vieron algo tuyo</p></div></div>${igLinea(serie('alcance'), compacto)}</div>
    <div class="tarjeta c6"><div class="tarjeta-cab"><div><h2>Visualizaciones diarias</h2><p class="sub">Veces que se vio tu contenido</p></div></div>${igLinea(serie('visualizaciones'), compacto)}</div>
    ${igHistorial()}
    <div class="tarjeta c12"><div class="tarjeta-cab"><div><h2>Publicaciones que más seguidores trajeron</h2><p class="sub">Seguimientos desde la publicación</p></div></div>${igMini(posts, p => '+' + nf(p.seguidores))}</div>
  </div>`;
}
function igLinea(puntos, fmt) {
  if (puntos.length < 2) return `<div class="vacio-grande">${sinDatos(puntos.length ? 'Hace falta más de un día' : 'Sin datos en este periodo')}</div>`;
  const W = igW(640), H = 200, L = 52, B = 24;
  const ys = puntos.map(p => p.y); let min = Math.min(...ys), max = Math.max(...ys); if (min === max) { min -= 1; max += 1; }
  const x0 = +puntos[0].x, x1 = +puntos[puntos.length - 1].x;
  const X = t => L + (t - x0) / Math.max(1, x1 - x0) * (W - L - 8), Y = v => 8 + (1 - (v - min) / (max - min)) * (H - B - 16);
  const pts = puntos.map(p => `${X(+p.x).toFixed(1)},${Y(p.y).toFixed(1)}`).join(' ');
  const marcas = [min, (min + max) / 2, max];
  return `<div class="grafica-envoltura"><svg class="ig-linea" viewBox="0 0 ${W} ${H}" role="img" aria-label="Evolución de ${fmt(puntos[0].y)} a ${fmt(puntos[puntos.length - 1].y)}">
    ${marcas.map(v => `<line x1="${L}" x2="${W - 8}" y1="${Y(v)}" y2="${Y(v)}" class="reticula"/><text x="${L - 8}" y="${Y(v) + 4}" text-anchor="end" class="eje">${fmt(Math.round(v))}</text>`).join('')}
    <text x="${L}" y="${H - 4}" class="eje">${fechaCorta(puntos[0].x)}</text><text x="${W - 8}" y="${H - 4}" text-anchor="end" class="eje">${fechaCorta(puntos[puntos.length - 1].x)}</text>
    <polygon points="${L},${H - B} ${pts} ${X(x1)},${H - B}" fill="var(--azul)" opacity=".12"/>
    <polyline points="${pts}" fill="none" stroke="var(--azul)" stroke-width="2" stroke-linejoin="round"/>
    ${puntos.map(p => `<circle cx="${X(+p.x)}" cy="${Y(p.y)}" r="6" fill="transparent"><title>${fechaCorta(p.x)}: ${fmt(p.y)}</title></circle>`).join('')}
  </svg></div>`;
}
function igColumnas(c) {
  const d = c.filter(x => x.altas != null || x.bajas != null);
  if (!d.length) return `<div class="vacio-grande">${sinDatos('Llega con la API (follows_and_unfollows)')}</div>`;
  const W = igW(640), H = 200, max = Math.max(1, ...d.map(x => Math.max(x.altas || 0, x.bajas || 0))), w = (W - 16) / d.length;
  return `<div class="grafica-envoltura"><svg class="ig-linea" viewBox="0 0 ${W} ${H}" role="img" aria-label="Altas y bajas diarias">
    <line x1="8" x2="${W - 8}" y1="${H / 2}" y2="${H / 2}" class="reticula"/>
    ${d.map((x, i) => { const ha = (x.altas || 0) / max * (H / 2 - 12), hb = (x.bajas || 0) / max * (H / 2 - 12); return `<g><title>${fechaCorta(x.fecha)}: +${x.altas ?? 0}, −${x.bajas ?? 0}</title><rect x="${8 + i * w + 1}" y="${H / 2 - ha}" width="${Math.max(1, w - 2)}" height="${ha}" fill="var(--azul)" rx="2"/><rect x="${8 + i * w + 1}" y="${H / 2}" width="${Math.max(1, w - 2)}" height="${hb}" fill="var(--coral)" rx="2"/></g>`; }).join('')}
  </svg></div>`;
}

// Cuándo empezaron a seguirte tus seguidores actuales, por meses (del archivo de Instagram; los que se fueron no cuentan).
function igHistorial() {
  const h = ig.datos.historial || [];
  if (!h.length) return '';
  const meses = {}; h.forEach(x => { const k = `${x.fecha.getFullYear()}-${String(x.fecha.getMonth() + 1).padStart(2, '0')}`; meses[k] = (meses[k] || 0) + x.n; });
  const claves = Object.keys(meses).sort(); const ini = claves[0].split('-').map(Number), fin = claves[claves.length - 1].split('-').map(Number);
  const serie = []; for (let y = ini[0], m = ini[1]; y < fin[0] || (y === fin[0] && m <= fin[1]); m === 12 ? (y++, m = 1) : m++) { const k = `${y}-${String(m).padStart(2, '0')}`; serie.push({ k, y, m, n: meses[k] || 0 }); }
  const max = Math.max(1, ...serie.map(x => x.n)), W = igW(900), H = 170, w = W / serie.length;
  const top = [...serie].sort((a, b) => b.n - a.n).slice(0, 3);
  const total = h.reduce((a, x) => a + x.n, 0);
  return `<div class="tarjeta c12"><div class="tarjeta-cab"><div><h2>Cuándo llegaron tus seguidores actuales</h2><p class="sub">${nf(total)} seguidores, por el mes en que empezaron a seguirte. Los que se fueron no aparecen. Mejores meses: ${top.map(t => `${MESES[t.m - 1]} de ${t.y} (${nf(t.n)})`).join(', ')}.</p></div></div>
    <div class="grafica-envoltura"><svg class="ig-linea" viewBox="0 0 ${W} ${H + 18}" role="img" aria-label="Seguidores actuales por mes de llegada">
    ${serie.map((x, i) => { const alto = x.n / max * (H - 6); return `<rect x="${(i * w + 1).toFixed(1)}" y="${(H - alto).toFixed(1)}" width="${Math.max(1, w - 2).toFixed(1)}" height="${alto.toFixed(1)}" rx="2" fill="var(--azul)" opacity="${top.includes(x) ? 1 : .55}"><title>${MESES[x.m - 1]} de ${x.y}: ${nf(x.n)}</title></rect>`; }).join('')}
    ${serie.filter(x => x.m === 1).map(x => { const i = serie.indexOf(x); return `<text x="${(i * w).toFixed(1)}" y="${H + 14}" class="eje">${x.y}</text>`; }).join('')}
    </svg></div></div>`;
}

// ------------------------------------------------------------ audiencia
function igAudiencia() {
  const el = document.getElementById('ig-audiencia');
  const a = ig.datos.audiencia;
  if (!a) { el.innerHTML = `<div class="rejilla">${igVacio('La audiencia (edad, género, ciudades, países y horas en línea) solo llega por la API de Instagram, y necesita al menos 100 seguidores.')}</div>`; return; }
  const barras = (o, n = 10, nombres) => { const e = Object.entries(o || {}).sort((x, y) => y[1] - x[1]).slice(0, n); const tot = Object.values(o || {}).reduce((s, v) => s + v, 0) || 1; return e.length ? igBarras(e.map(([k, v]) => ({ nombre: nombres?.[k] || k, valor: v, detalle: pct(v / tot, 0) })), v => nf(v)) : `<div class="vacio-grande">${sinDatos()}</div>`; };
  const en1625 = a.edad ? ((a.edad['13-17'] || 0) * 0.4 + (a.edad['18-24'] || 0)) / (Object.values(a.edad).reduce((s, v) => s + v, 0) || 1) : null;
  el.innerHTML = `<div class="rejilla">
    ${igKpi('Público objetivo (≈16–25)', pct(en1625, 0), '<span class="extra">estimado con 13–17 y 18–24</span>', 'oscura')}
    ${igKpi('Mujeres', a.genero ? pct((a.genero.F || 0) / Object.values(a.genero).reduce((s, v) => s + v, 1), 0) : null)}
    ${igKpi('Hombres', a.genero ? pct((a.genero.M || 0) / Object.values(a.genero).reduce((s, v) => s + v, 1), 0) : null)}
    ${a.resumen_90 ? igKpi('Últimos 90 días', `${a.resumen_90.altas - a.resumen_90.bajas >= 0 ? '+' : '−'}${nf(Math.abs(a.resumen_90.altas - a.resumen_90.bajas))}`, `<span class="extra">+${nf(a.resumen_90.altas)} altas, −${nf(a.resumen_90.bajas)} bajas (${esc(a.resumen_90.periodo || '')})</span>`, a.resumen_90.bajas > a.resumen_90.altas ? 'atencion' : '') : igKpi('Actualizado', a.actualizado ? fechaCorta(new Date(a.actualizado)) : null, '<span class="extra">la API da el mes en curso</span>')}
    <div class="tarjeta c6"><div class="tarjeta-cab"><div><h2>Edad</h2><p class="sub">Seguidores por tramo</p></div></div>${barras(a.edad, 8)}</div>
    <div class="tarjeta c6"><div class="tarjeta-cab"><div><h2>Género</h2><p class="sub">Como lo da Instagram</p></div></div>${barras(a.genero, 3, { F: 'Mujeres', M: 'Hombres', U: 'Sin indicar' })}</div>
    <div class="tarjeta c6"><div class="tarjeta-cab"><div><h2>Ciudades</h2><p class="sub">Las diez primeras</p></div></div>${barras(a.ciudades)}</div>
    <div class="tarjeta c6"><div class="tarjeta-cab"><div><h2>Países</h2><p class="sub">Los diez primeros</p></div></div>${barras(a.paises)}</div>
    ${a.interaccion_edad ? `<div class="tarjeta c12"><div class="tarjeta-cab"><div><h2>Quién interactúa, por edad</h2><p class="sub">Cuentas que han interactuado (no solo seguidores)</p></div></div>${barras(a.interaccion_edad, 8)}</div>` : ''}
  </div>`;
}

// ------------------------------------------------------------ estudio
function igEstudio() {
  const el = document.getElementById('ig-estudio');
  if (el.dataset.listo) return; el.dataset.listo = '1';
  el.innerHTML = `<article class="tarjeta ig-estudio">
  <p class="ig-entradilla">Para una cuenta de memes de actualidad, famosos, noticias y videojuegos, con público español de 16 a 25 años. Estudio hecho el 3 de diciembre de 2026. Lo que aquí son hipótesis, el panel las comprueba con tus datos en «horarios.» y «formatos y temas.».</p>

  <h2>1. Lo que de verdad decide el alcance</h2>
  <p>Instagram ordena cada publicación con tres señales que su responsable, Adam Mosseri, ha repetido desde 2025: <b>tiempo de visionado</b>, <b>me gusta por alcance</b> y <b>envíos por alcance</b> (cuántas personas lo mandan por mensaje de cada cien que lo ven). Para llegar a gente que no te sigue, la que más pesa es la de los envíos. En memes esto es una ventaja: un meme existe para mandárselo a un amigo. Por eso el panel destaca «envíos por alcance» por encima de los me gusta.</p>
  <ul>
    <li><b>Reels</b>: el formato que más reparte a no seguidores.</li>
    <li><b>Carruseles y fotos</b>: más interacción por cuenta alcanzada (los datos de Buffer dan alrededor de 6,9 % en carrusel frente a 3,3 % en reels) y se guardan y envían mucho. Un carrusel de «los 5 mejores memes de la semana sobre X» es un formato natural para ti.</li>
    <li>La hora importa menos que esto: una buena hora no salva un meme flojo y un meme que se envía mucho sigue repartiéndose durante días.</li>
  </ul>

  <h2>2. El riesgo más serio para una cuenta de memes: la originalidad</h2>
  <p>El 30 de abril de 2026 Instagram anunció que las cuentas que <b>sobre todo republican contenido ajeno</b> (fotos y carruseles incluidos, no solo reels) dejan de ser recomendables en todo Instagram: tus seguidores te siguen viendo, pero dejas de aparecer en Explorar, Reels y sugerencias, que es de donde sale el crecimiento. Usar plantillas o clips conocidos está permitido <b>si añades algo propio</b>: texto, montaje, reacción, contexto. Según guías de terceros (no confirmado por Meta), se mira una ventana móvil de 30 días.</p>
  <p><b>Qué hacer</b>: que cada publicación lleve tu toque (rótulo propio, combinación de imágenes, chiste nuevo); nada de subir el vídeo de X o TikTok tal cual, y menos con marca de agua de otra red. Cita al autor cuando uses su contenido. El panel vigila esto con la columna «original».</p>

  <h2>3. A qué horas publicar</h2>
  <p>Los estudios grandes (Buffer, 9,6 millones de publicaciones; Sprout Social; PostPlanify) están medidos en horario de EE. UU. y no se ponen de acuerdo en la hora, aunque sí en los días: de martes a jueves rinden mejor, y viernes y sábado peor. Para la Generación Z las pistas apuntan a la tarde y la noche. Traducido a los horarios españoles, que comen y cenan más tarde, y a un público en clase o en la universidad por la mañana, el punto de partida es:</p>
  <table class="datos"><thead><tr><th>Franja (Madrid)</th><th>Días</th><th>Por qué</th></tr></thead><tbody>
    <tr><td>21:00–23:30</td><td>todos (domingo incluido)</td><td>El pico del día: después de cenar, en el sofá o la cama. Tu hueco principal.</td></tr>
    <tr><td>14:00–15:30</td><td>lunes a viernes</td><td>Salida de clase y comida.</td></tr>
    <tr><td>18:30–20:00</td><td>lunes a viernes</td><td>Vuelta a casa, tarde libre.</td></tr>
    <tr><td>12:00–14:00</td><td>sábado y domingo</td><td>Se levantan tarde y miran el móvil antes de comer.</td></tr>
    <tr><td>22:00–00:30</td><td>viernes y sábado</td><td>La noche se alarga; el resto del día, menos uso.</td></tr>
  </tbody></table>
  <p><b>Evita</b> de 2:00 a 9:00 y la franja de clase (de 9:00 a 13:30 entre semana). Publica 15 o 30 minutos <b>antes</b> del pico, para que el primer empujón (la primera hora) caiga cuando más gente hay.</p>
  <p><b>La excepción que más pesa en tu nicho</b>: la actualidad. Un meme sobre una noticia rinde muchísimo más en las primeras 1 a 3 horas que en el hueco perfecto del día siguiente. Regla práctica: lo de última hora, ya; lo atemporal (famosos, videojuegos en general), a los huecos buenos.</p>

  <h2>4. Cuántas publicaciones al día</h2>
  <p>No hay una cifra oficial. Mosseri insiste en que la <b>constancia</b> pesa más que el volumen, y Buffer ve que publicar de 3 a 5 veces por semana ya mejora el crecimiento frente a menos. Las cuentas de memes viven de más volumen porque el contenido es corto y caduca rápido, pero cada publicación compite con la anterior por el mismo público.</p>
  <ul>
    <li><b>Feed (fotos, carruseles, reels): de 1 a 3 al día</b>, con 2 como objetivo sostenible. Una en el hueco de noche siempre; la segunda a mediodía o en la tarde; la tercera solo si hay noticia.</li>
    <li><b>Separación</b>: al menos 3 horas entre publicaciones del feed.</li>
    <li><b>Reparto semanal orientativo</b>: 4 a 7 reels (para crecer) y el resto fotos o carruseles (para que te envíen y guarden); 1 carrusel recopilatorio a la semana.</li>
    <li><b>Historias: de 3 a 8 al día</b>. No compiten con el feed y mantienen el contacto: encuestas («¿quién tiene razón?»), memes rápidos, avisos de la publicación nueva.</li>
    <li><b>Sostenible</b> quiere decir que lo puedas mantener 3 meses seguidos. Mejor 2 al día todos los días que 6 un día y ninguna los tres siguientes.</li>
  </ul>
  <p>La pestaña «horarios.» tiene la prueba con tus datos: agrupa los días por cuántas publicaste y compara el alcance por publicación y el del día. Mientras subir de 2 a 3 haga crecer el alcance del día sin hundir el de cada publicación, la tercera merece la pena.</p>

  <h2>5. Plan de prueba de 4 semanas</h2>
  <ol>
    <li>Semanas 1 y 2: 2 publicaciones al día, siempre una entre 21:00 y 23:00 y la otra rotando entre 14:00, 19:00 y fin de semana a mediodía. Historias a diario.</li>
    <li>Semanas 3 y 4: 3 al día los días con noticia, 2 el resto. Prueba carrusel recopilatorio el domingo.</li>
    <li>Cada domingo, mira «horarios.» y «formatos y temas.»: qué huecos y temas tienen más envíos por alcance. Con unas 40 publicaciones el mapa empieza a ser fiable; el panel le da cada vez más peso a tus datos y menos al estudio.</li>
    <li>Lo que mires: envíos por alcance, seguidores por cada 1.000 de alcance y bajas. Los me gusta, en segundo plano.</li>
  </ol>

  <h2>Fuentes</h2>
  <ul class="ig-fuentes">
    <li><a href="https://buffer.com/resources/when-is-the-best-time-to-post-on-instagram/" target="_blank" rel="noopener">Buffer: Best time to post on Instagram (9,6 M publicaciones, sept. 2026)</a></li>
    <li><a href="https://buffer.com/resources/best-time-to-post-social-media/" target="_blank" rel="noopener">Buffer: Best time to post on social media 2026</a></li>
    <li><a href="https://postplanify.com/blog/best-time-to-post-instagram" target="_blank" rel="noopener">PostPlanify: Best time to post on Instagram 2026</a></li>
    <li><a href="https://www.influize.com/blog/best-time-to-post-on-instagram" target="_blank" rel="noopener">Influize: Best time to post (Generación Z)</a></li>
    <li><a href="https://kompozy.io/news/instagram-mosseri-ranking-signals-guidance" target="_blank" rel="noopener">Kompozy: Mosseri y las señales por alcance</a></li>
    <li><a href="https://uppbeat.io/blog/creator-news/whats-working-on-instagram-right-now-carousels-and-sends-says-adam-mosseri" target="_blank" rel="noopener">Uppbeat: carruseles y envíos, según Mosseri</a></li>
    <li><a href="https://techcrunch.com/2026/04/30/instagram-restricts-reach-of-content-aggregators-in-new-crackdown/" target="_blank" rel="noopener">TechCrunch: Instagram contra las cuentas agregadoras (30 abr. 2026)</a></li>
    <li><a href="https://petapixel.com/2026/04/30/new-instagram-policies-target-reposted-content/" target="_blank" rel="noopener">PetaPixel: nuevas normas sobre contenido republicado</a></li>
    <li><a href="https://viralis.space/articles/instagram-originality-rules" target="_blank" rel="noopener">Viralis: reglas de originalidad y recuperación</a></li>
  </ul>
  </article>`;
}

// ------------------------------------------------------------ datos
function igDatos() {
  const el = document.getElementById('ig-datos');
  const est = ig.datos.estado; const d = ig.datos;
  const fila = (n, desc, cuantos) => `<tr><td><code>${n}</code></td><td>${desc}</td><td class="num">${cuantos}</td></tr>`;
  el.innerHTML = `<div class="rejilla">
    <div class="tarjeta c6"><div class="tarjeta-cab"><div><h2>Estado</h2><p class="sub">${ig.origen === 'ejemplo' ? 'Viendo datos de ejemplo' : est?.ultima_sync ? 'Última sincronización: ' + igFechaLarga(est.ultima_sync) : 'Todavía sin sincronizar'}</p></div>
      <button type="button" class="boton${ig.ejemplo ? ' activo' : ''}" data-ig-ejemplo>${ig.ejemplo ? 'quitar ejemplo' : 'ver ejemplo'}</button></div>
      <div class="tabla-envoltura"><table class="datos"><thead><tr><th>Archivo</th><th>Qué guarda</th><th class="num">Filas</th></tr></thead><tbody>
      ${fila('publicaciones.csv', 'Una fila por publicación, con sus métricas', d.posts.length)}
      ${fila('cuenta.csv', 'Una fila por día: seguidores, alcance, altas y bajas…', d.cuenta.length)}
      ${fila('audiencia.json', 'Edad, género, ciudades, países y horas en línea', d.audiencia ? 'sí' : '–')}
      ${fila('estado.json', 'Última sincronización, caducidad del permiso y avisos', est ? 'sí' : '–')}
      </tbody></table></div>
      ${est?.token_caduca ? `<p class="nota-tareas">El permiso de la API caduca el ${igFechaLarga(est.token_caduca)}. El script lo renueva solo si está el secreto <code>GH_PAT</code>.</p>` : ''}
      ${est?.api_bloqueada ? `<ul class="ig-avisos"><li class="coral">Meta no deja leer las estadísticas desde el ${igFechaLarga(est.api_bloqueada.desde)}: «${esc(est.api_bloqueada.mensaje)}».</li></ul>` : ''}
      ${(est?.avisos || []).length ? `<ul class="ig-avisos">${est.avisos.map(a => `<li class="gris">${esc(a)}</li>`).join('')}</ul>` : ''}</div>
    <div class="tarjeta c6"><div class="tarjeta-cab"><div><h2>Importar el CSV de Meta</h2><p class="sub">Desde Meta Business Suite: Estadísticas, Contenido, Exportar datos</p></div></div>
      <p>Elige el CSV que exporta Meta. El panel lo convierte a <code>publicaciones.csv</code>, lo junta con lo que ya hay (sin pisar tus temas ni marcas de original) y te lo deja descargar. Súbelo a <code>datos/instagram/</code> o pásaselo a Claude, que lo hace con <code>scripts/instagram.py importar</code>.</p>
      <label class="boton ig-archivo">elegir CSV de Meta<input type="file" id="ig-importar" accept=".csv,text/csv" class="vh"></label>
      <p id="ig-importar-estado" class="nota-tareas" aria-live="polite"></p></div>
    <div class="tarjeta c12 ig-estudio"><h2>Cómo se llenan los datos</h2>
      <ol>
        <li><b>Automático (lo recomendado)</b>: la API de Instagram. Necesita la cuenta en modo <b>profesional</b> (creador o empresa; es gratis, en Configuración, Tipo de cuenta). Con una app de Meta para desarrolladores y el permiso <code>instagram_business_basic</code> e <code>instagram_business_manage_insights</code> se saca un token de larga duración (60 días). Ese token va como secreto <code>IG_TOKEN</code> del repositorio, nunca en un archivo, y la acción <code>instagram.yml</code> sincroniza cada 6 horas: todas las publicaciones con sus métricas, las historias (solo duran 24 h en la API, por eso tan a menudo), las cifras diarias de la cuenta y la audiencia.</li>
        <li><b>Manual</b>: el CSV de Meta Business Suite (arriba). Trae alcance, visualizaciones, me gusta, envíos, guardados y seguimientos por publicación, hasta 90 días atrás por exportación. No trae audiencia ni horas en línea.</li>
        <li><b>Todo el historial</b>: Configuración, Centro de cuentas, Tu información y permisos, Descargar tu información (formato JSON). Trae todas tus publicaciones con fecha y texto desde el primer día, pero casi sin métricas. Sirve para tener la lista completa; las métricas antiguas, la API las da para cada publicación aunque sea vieja.</li>
      </ol>
      <h2>Formato de publicaciones.csv</h2>
      <p><code>id, fecha (AAAA-MM-DD HH:MM, hora de Madrid), tipo (foto, carrusel, reel, historia), tema (${Object.keys(IG_TEMAS).join(', ')}), original (si, no), texto, enlace, visualizaciones, alcance, me_gusta, comentarios, compartidos, guardados, seguidores_ganados, visitas_perfil, tiempo_medio_s, duracion_s, notas</code>. Las columnas tema, original y notas son tuyas: la sincronización no las pisa.</p>
      <h2>Formato de cuenta.csv</h2>
      <p><code>fecha, seguidores, siguiendo, publicaciones, alcance, visualizaciones, interacciones, cuentas_interaccion, visitas_perfil, toques_enlace, altas, bajas</code></p>
      <p class="nota-tareas">Este repositorio es público: lo que hay en datos/instagram/ se puede ver con el enlace. Son métricas agregadas de una cuenta pública, sin datos de personas; el token nunca se guarda aquí.</p></div>
  </div>`;
}
// Convierte el CSV de Meta Business Suite (en inglés o en español) al formato del panel.
function igDesdeMeta(filas) {
  const k0 = filas.claves || []; const busca = (...re) => k0.find(k => re.some(r => r.test(k)));
  const c = {
    id: busca(/^post_id$/, /identificador/), texto: busca(/^description$/, /^descripcion$/), fecha: busca(/publish_time/, /hora_de_publicacion/, /fecha_de_publicacion/),
    enlace: busca(/permalink/, /enlace_permanente/), tipo: busca(/post_type/, /tipo_de_publicacion/), vis: busca(/^views$/, /^visualizaciones$/, /^impressions$/, /^impresiones$/),
    alc: busca(/^reach$/, /^alcance$/), mg: busca(/^likes$/, /^me_gusta$/), com: busca(/^comments$/, /^comentarios$/), comp: busca(/^shares$/, /compartid/),
    gua: busca(/^saves$/, /guardad/), seg: busca(/^follows$/, /seguimientos/), dur: busca(/duration/, /duracion/),
  };
  const ingles = !!busca(/publish_time/);
  const tipo = t => { t = (t || '').toLowerCase(); return /carousel|carrusel/.test(t) ? 'carrusel' : /reel|video|vídeo/.test(t) ? 'reel' : /stor|histori/.test(t) ? 'historia' : 'foto'; };
  const fechaMeta = v => { const m = (v || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})/); if (!m) return v; let [a, b] = [+m[1], +m[2]]; const mmdd = a > 12 ? false : b > 12 ? true : ingles; const [dd, mm] = mmdd ? [b, a] : [a, b]; return `${m[3]}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')} ${m[4].padStart(2, '0')}:${m[5]}`; };
  return filas.map(f => ({ id: f[c.id] || f[c.enlace], fecha: fechaMeta(f[c.fecha]), tipo: tipo(f[c.tipo]), tema: igTemaDe(f[c.texto] || ''), original: '', texto: f[c.texto] || '', enlace: f[c.enlace] || '',
    visualizaciones: f[c.vis] || '', alcance: f[c.alc] || '', me_gusta: f[c.mg] || '', comentarios: f[c.com] || '', compartidos: f[c.comp] || '', guardados: f[c.gua] || '', seguidores_ganados: f[c.seg] || '', duracion_s: f[c.dur] || '' })).filter(x => x.id && x.fecha);
}
const IG_PALABRAS = {
  videojuegos: /\b(gta|nintendo|switch|playstation|ps5|ps6|xbox|steam|fortnite|minecraft|valorant|lol|league|cod|call of duty|fifa|ea ?fc|pokemon|pokémon|zelda|mario|gamer|videojuego|juegazo|elden|roblox|twitch|streamer|game ?pass|ubisoft|rockstar)\b/i,
  deportes: /\b(f[uú]tbol|liga|laliga|champions|bar[cç]a|real madrid|atleti|mbapp[eé]|vin[ií]cius|lamine|messi|cristiano|f1|alonso|nadal|alcaraz|nba|mundial|eurocopa|selecci[oó]n)\b/i,
  internacional: /\b(trump|biden|eeuu|ee\.uu|usa|rusia|putin|ucrania|china|israel|gaza|ir[aá]n|corea|europa|ue|otan|macron|milei|maduro|venezuela|onu)\b/i,
  nacional: /\b(espa[ñn]a|gobierno|s[aá]nchez|feij[oó]o|abascal|ayuso|psoe|pp|vox|sumar|podemos|congreso|moncloa|rey|felipe|catalu[ñn]a|dana|renfe|hacienda|alquiler)\b/i,
  famosos: /\b(famos[oa]|cantante|actor|actriz|influencer|ibai|rosal[ií]a|shakira|bad bunny|quevedo|aitana|taylor|kardashian|drake|kanye|ye|bizarrap|operaci[oó]n triunfo|ot|gran hermano|supervivientes|broncano|la revuelta|el hormiguero|tiktoker|youtuber|famoseo)\b/i,
};
function igTemaDe(t) { for (const [k, re] of Object.entries(IG_PALABRAS)) if (re.test(t)) return k; return /\b(hoy|[uú]ltima hora|noticia|breaking)\b/i.test(t) ? 'actualidad' : 'otros'; }
async function igImportar(file) {
  const out = document.getElementById('ig-importar-estado');
  try {
    const nuevas = igDesdeMeta(leerCSV(await file.text()));
    if (!nuevas.length) { out.textContent = 'No reconozco ese CSV: ¿es la exportación de contenido de Meta Business Suite?'; return; }
    const cols = ['id', 'fecha', 'tipo', 'tema', 'original', 'texto', 'enlace', 'visualizaciones', 'alcance', 'me_gusta', 'comentarios', 'compartidos', 'guardados', 'seguidores_ganados', 'visitas_perfil', 'tiempo_medio_s', 'duracion_s', 'notas'];
    let previas = [];
    try { const r = await fetch(IG_RUTA + 'publicaciones.csv?t=' + Date.now(), { cache: 'no-store' }); if (r.ok) previas = leerCSV(await r.text()); } catch (e) { /* sin archivo previo */ }
    const mapa = new Map(previas.map(p => [p.id || p.enlace, p]));
    nuevas.forEach(n => { const v = mapa.get(n.id) || [...mapa.values()].find(p => p.enlace && p.enlace === n.enlace); const k = v ? (v.id || v.enlace) : n.id; mapa.set(k, { ...n, ...(v ? { id: v.id || n.id, tema: v.tema || n.tema, original: v.original || '', notas: v.notas || '', visitas_perfil: v.visitas_perfil || '', tiempo_medio_s: v.tiempo_medio_s || '' } : {}) }); });
    const q = v => /[",\n;]/.test(String(v ?? '')) ? `"${String(v).replace(/"/g, '""')}"` : (v ?? '');
    const lista = [...mapa.values()].sort((a, b) => (a.fecha || '').localeCompare(b.fecha || ''));
    igDescargar('publicaciones.csv', [cols.join(','), ...lista.map(p => cols.map(c => q(p[c])).join(','))].join('\n'));
    out.textContent = `${nuevas.length} publicaciones leídas; ${lista.length} en total. Se ha descargado publicaciones.csv: súbelo a datos/instagram/.`;
  } catch (e) { out.textContent = 'No se pudo leer: ' + e.message; }
}

// ------------------------------------------------------------ ejemplo
function igEjemplo() {
  let s = 7; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
  const textos = ['Cuando dicen que GTA VI sale "pronto" otra vez', 'El Congreso hoy a las 9 de la mañana', 'Trump intentando explicar los aranceles', 'Nadie: / Ibai a las 3 de la mañana:', 'Mi cartera viendo las rebajas de Steam', 'La DANA de memes de este finde', 'Bad Bunny anunciando gira y mi cuenta corriente', 'Cuando el Barça empata con el colista', 'Nintendo subiendo precios como si nada', 'Gran Hermano otra vez en la tele', 'El alquiler en Madrid explicado con gatos', 'Putin y Trump en la misma foto', 'Últimas noticias: el lunes sigue existiendo', 'Los 5 mejores memes de la semana', 'Rosalía sacando disco sin avisar'];
  const posts = []; const cuenta = []; let seg = 4200;
  for (let d = 89; d >= 0; d--) {
    const dia = new Date(hoy); dia.setDate(dia.getDate() - d);
    const n = rnd() < .15 ? 3 : rnd() < .6 ? 2 : 1;
    let altasDia = 0;
    for (let i = 0; i < n; i++) {
      const h = [22, 14, 19, 21, 12, 23, 10][Math.floor(rnd() * 7)]; const f = new Date(dia); f.setHours(h, rnd() < .5 ? 0 : 30);
      const tipo = rnd() < .45 ? 'reel' : rnd() < .7 ? 'foto' : 'carrusel';
      const original = rnd() < .8 ? 'si' : 'no';
      const fh = { 22: 1.5, 21: 1.35, 23: 1.2, 14: 1.1, 19: 1, 12: .9, 10: .55 }[h] * (tipo === 'reel' ? 1.8 : 1) * (original === 'si' ? 1.15 : .6) * (n === 3 ? .8 : 1) * (.5 + rnd() * 1.4);
      const alc = Math.round(seg * .35 * fh * (rnd() < .05 ? 6 : 1)); const t = textos[Math.floor(rnd() * textos.length)];
      const ganados = Math.round(alc * (0.002 + rnd() * .006)); altasDia += ganados;
      posts.push({ id: 'e' + posts.length, fecha: `${iso(f)} ${igHora(f)}`, tipo, tema: igTemaDe(t), original, texto: t + (rnd() < .5 ? ' #memes #humor' : ''), enlace: '',
        visualizaciones: Math.round(alc * (1.4 + rnd())), alcance: alc, me_gusta: Math.round(alc * (.05 + rnd() * .05)), comentarios: Math.round(alc * .004 * rnd() * 3), compartidos: Math.round(alc * (.01 + rnd() * .03) * (tipo === 'foto' ? 1.3 : 1)), guardados: Math.round(alc * (.004 + rnd() * .01)), seguidores_ganados: ganados, visitas_perfil: Math.round(alc * .02), tiempo_medio_s: tipo === 'reel' ? (3 + rnd() * 6).toFixed(1) : '', duracion_s: tipo === 'reel' ? Math.round(7 + rnd() * 20) : '' });
    }
    const bajas = Math.round(altasDia * (.2 + rnd() * .3)); seg += altasDia - bajas;
    cuenta.push({ fecha: iso(dia), seguidores: seg, alcance: Math.round(seg * (.5 + rnd())), visualizaciones: Math.round(seg * (1.5 + rnd() * 2)), visitas_perfil: Math.round(seg * .03), toques_enlace: Math.round(rnd() * 10), altas: altasDia, bajas });
  }
  const activos = Array.from({ length: 7 }, (_, d) => Array.from({ length: 24 }, (_, h) => Math.round(seg * .25 * (h < 3 ? .5 - h * .12 : h < 8 ? .05 : h < 14 ? .25 + (d > 4 ? .2 : 0) : h < 16 ? .55 : h < 20 ? .5 : h < 24 ? .75 + (h - 20) * .06 : .3) * (d > 4 && h >= 22 ? 1.1 : 1))));
  return { posts: posts.map(p => ({ ...p })), cuenta, estado: { cuenta: 'ejemplo', ultima_sync: new Date().toISOString() },
    audiencia: { actualizado: new Date().toISOString(), edad: { '13-17': 820, '18-24': 2400, '25-34': 900, '35-44': 210, '45-54': 60 }, genero: { M: 2900, F: 1400, U: 90 }, ciudades: { Madrid: 900, Barcelona: 610, Valencia: 300, Sevilla: 260, Zaragoza: 180, 'Málaga': 150, Bilbao: 120 }, paises: { 'España': 3800, 'México': 200, Argentina: 120, Colombia: 80 }, activos } };
}

// ------------------------------------------------------------ eventos
document.addEventListener('click', ev => {
  const b = ev.target.closest('[data-ig],[data-ig-orden],[data-ig-ejemplo],#ig-exportar'); if (!b) return;
  if (b.dataset.ig) { ig.vista = b.dataset.ig; guardado('ig-vista', ig.vista); igPintar(); window.scrollTo({ top: 0 }); }
  else if (b.dataset.igOrden) { const k = b.dataset.igOrden; ig.orden = { campo: k, dir: ig.orden.campo === k && ig.orden.dir === 'descending' ? 'ascending' : 'descending' }; igPintar(); document.querySelector(`[data-ig-orden="${k}"]`)?.focus(); }
  else if (b.hasAttribute('data-ig-ejemplo')) { ig.ejemplo = !ig.ejemplo; guardado('ig-ejemplo', ig.ejemplo ? '1' : '0'); igCargar(); }
  else if (b.id === 'ig-exportar') igExportar();
});
document.addEventListener('change', ev => {
  const id = ev.target.id;
  if (id === 'ig-periodo') { if (ig.vista === 'conclusiones') { ig.periodoConc = ev.target.value; guardado('ig-periodo-conc', ig.periodoConc); } else { ig.periodo = ev.target.value; guardado('ig-periodo', ig.periodo); } igPintar(); }
  else if (id === 'ig-f-tipo' || id === 'ig-f-tema') { ig.filtro[id === 'ig-f-tipo' ? 'tipo' : 'tema'] = ev.target.value; igPintar(); }
  else if (id === 'ig-orden-movil') { ig.orden = { campo: ev.target.value, dir: 'descending' }; igPintar(); }
  else if (id === 'ig-mapa-metrica') { ig.metricaMapa = ev.target.value; guardado('ig-mapa', ig.metricaMapa); igPintar(); }
  else if (id === 'ig-importar' && ev.target.files[0]) igImportar(ev.target.files[0]);
});
let igBusca; document.addEventListener('input', ev => { if (ev.target.id !== 'ig-f-q') return; clearTimeout(igBusca); igBusca = setTimeout(() => { ig.filtro.q = ev.target.value; const pos = ev.target.selectionStart; igPintar(); const q = document.getElementById('ig-f-q'); q.focus(); q.setSelectionRange(pos, pos); }, 250); });

// En el móvil la barra de secciones se desplaza en horizontal: deja a la vista la sección activa.
function centrarNav() {
  if (innerWidth > 900) return;
  document.querySelectorAll('.nav:not(.oculto) [aria-current="page"]').forEach(b => {
    const nav = b.parentElement; nav.scrollTo({ left: b.offsetLeft - (nav.clientWidth - b.offsetWidth) / 2, behavior: 'smooth' });
  });
}
document.addEventListener('click', ev => { if (ev.target.closest('[data-vista],[data-ir],[data-ig],[data-espacio]')) setTimeout(centrarNav, 0); });
addEventListener('load', () => setTimeout(centrarNav, 300));

// Cambio entre los dos espacios de Pulsos: Bitácora (todo lo de antes) e Instagram.
function ponerEspacio(e) {
  document.documentElement.dataset.espacio = e; guardado('espacio', e);
  document.getElementById('espacio-bitacora').classList.toggle('oculto', e !== 'bitacora');
  document.getElementById('espacio-instagram').classList.toggle('oculto', e !== 'instagram');
  document.getElementById('nav').classList.toggle('oculto', e !== 'bitacora');
  document.getElementById('nav-ig').classList.toggle('oculto', e !== 'instagram');
  document.querySelectorAll('[data-espacio]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.espacio === e)));
  document.getElementById('marca-sub').textContent = e === 'instagram' ? 'instagram' : 'bitácora';
  if (e === 'instagram') igPintar(); else if (estado.actualizado) pintar();
  if (location.hash !== '#' + e) history.replaceState(null, '', '#' + e);
}
document.addEventListener('click', ev => { const b = ev.target.closest('[data-espacio]'); if (b) { ponerEspacio(b.dataset.espacio); window.scrollTo({ top: 0 }); } });
let igEraMovil = igMovil();
addEventListener('resize', () => { if (igMovil() !== igEraMovil) { igEraMovil = igMovil(); igPintar(); } });
const igCab = document.getElementById('ig-cabecera');
addEventListener('scroll', () => igCab.classList.toggle('pegada', scrollY > 8), { passive: true });
ponerEspacio(location.hash === '#instagram' ? 'instagram' : location.hash === '#bitacora' ? 'bitacora' : guardado('espacio') || 'bitacora');
igCargar();
setInterval(() => { if (!document.hidden && ig.origen !== 'ejemplo') igCargar(); }, 5 * 60000);
setInterval(() => { if (!document.hidden && ig.vista === 'directo' && ig.origen !== 'ejemplo') igCargar(); }, 90000);
