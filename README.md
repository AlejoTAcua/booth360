# Booth 360

App web (PWA) para plataforma 360: graba con la cámara del iPhone, edita el video con velocidades
(rápido, lento, reverso/boomerang), efectos animados (brillos, estrellas, corazones, bokeh, confeti),
texto o PNG superpuesto y música recortada, y lo guarda en el teléfono listo para enviar por WhatsApp.
Reemplaza el flujo que hoy se hace con LumaBooth, sin suscripción mensual.

Todo se procesa en el teléfono (sin servidor, sin internet durante el evento). Los videos no salen del
iPhone salvo que vos los compartas.

## Instalación (una sola vez)

La app necesita abrirse por **HTTPS** para que Safari permita la cámara. La forma más simple y gratis:

1. Subí la carpeta `booth360` a un hosting estático. Opciones gratuitas:
   - **Netlify Drop**: entrá a https://app.netlify.com/drop y arrastrá la carpeta. Te da una URL `https://....netlify.app`.
   - **GitHub Pages**: creá un repositorio, subí los archivos y activá Pages en Settings → Pages (branch `main`, carpeta `/`).
   - **Cloudflare Pages** o **Vercel**: también sirven, es un sitio estático sin build.
2. En el iPhone abrí la URL en **Safari**.
3. Tocá **Compartir → “Agregar a inicio”**. Queda como app a pantalla completa, con ícono propio, y funciona sin conexión después de la primera carga.
4. La primera vez que toques **Grabar** Safari va a pedir permiso de cámara: aceptá.

Requisitos: iPhone con iOS 17 o superior (usa WebCodecs). También funciona en Android con Chrome.

Para probar en una computadora: `python3 -m http.server 8787` dentro de la carpeta y abrir `http://localhost:8787`.

## Uso en el evento (lo que hace el personal)

1. En el **inicio** se ve cómo va a quedar el video (no hay nada que elegir: el texto, el marco y lo demás se cambian en Preparar evento).
2. **Grabar 360** → se abre la cámara. Tocá el botón redondo (**GRABAR**): aparece el cartel, la cuenta regresiva y graba los segundos preparados (15 de fábrica).
3. La app edita el video al instante (se ve el avance en pantalla).
4. En el resultado: **Compartir o guardar** (hoja de compartir del teléfono: “Guardar video”, WhatsApp, AirDrop), **Grabar otro** (vuelve a la cámara) o la **✕** (vuelve al inicio).
5. Todos los videos quedan solos en **Galería y compartir**: el editado y también el original sin editar, achicado (pestañas “Editados” y “Sin editar”). Con “Elegir varios” se mandan muchos juntos (en tandas de 6) o se vuelven a editar varios de una vez.

**Preparar evento** (lo usa el dueño antes de la fiesta): se abre dejando el dedo apretado sobre ese botón del inicio (un toque corto no lo abre, para que nadie cambie la preparación sin querer). Adentro: **Evento** (nombre, evento nuevo como copia, traer un `.evento360`, borrar), **Texto y marco**, **Música**, **Duración y velocidades**, **Efectos y color**, **Arranque** y **Este teléfono (avanzado)**. Todo lo que se cambia se guarda solo en el evento elegido. Arriba, **Probar cómo queda** edita un video con lo elegido sin guardarlo (la última grabación, un video tuyo con “usar otro video”, o un video de ejemplo que arma la app).

**Empezar al girar la plataforma** (opcional, apagado de fábrica): Preparar evento → Arranque. Usa el giroscopio del teléfono: cuando el brazo gira, arranca la cuenta regresiva y graba; se vuelve a habilitar cuando la plataforma queda quieta 2 segundos. Con la opción prendida, en la cámara aparece un botón que lo pone **en pausa** por si arranca sola (no cambia lo preparado). El botón de grabar funciona siempre.

**Control Bluetooth**: un control tipo teclado o de presentaciones (Enter, espacio, flechas o Página arriba/abajo) empieza la grabación en la pantalla de grabar; si lo apretás mientras graba, la corta antes (mínimo 1 segundo). En la pantalla del resultado vuelve a la cámara ("Grabar otro"). Los controles que solo mandan "subir volumen" (los de selfie más baratos) no sirven desde Safari.

## Funciones en prueba (beta)

Hay funciones nuevas que todavía se están probando. Están publicadas pero **apagadas**: la app se comporta igual que siempre hasta que se prenden en **Preparar evento → Este teléfono → "Probar las funciones nuevas en este teléfono"**. Se prenden y apagan por teléfono (los demás teléfonos no cambian), la app se vuelve a abrir sola y en el inicio aparece el cartel **BETA**. Apagarla deja todo como antes y no toca los videos.

Con la beta prendida aparecen (cada una con su interruptor, marcado BETA):

- **Cambios de velocidad suaves**: acelera y frena de a poco en vez de saltar (se nota en los estilos de una pasada).
- **Golpe**: un poco de zoom y un destello en cada cambio de velocidad.
- **Marcos listos**: cinco estilos dibujados por la app (Dorado XV, Boda, Egresados, Cumple, Neón).
- **Contador de la noche** en el inicio: videos hechos, compartidos y subidos.
- **Mandar por WhatsApp**: se escribe el número y abre el chat de esa persona sin agendarla, con el mensaje ya escrito.
- **QR del video**: cada video se sube al Google Drive del negocio (puente `herramientas/puente-google-drive.gs`, versión 2) y el resultado muestra el QR. La dirección y la clave del puente se cargan en el teléfono; nunca van en la app publicada.

## Novedades (diciembre 2026)

- **Que ningún video se quede sin su canción** (v27). El dueño avisó que “a veces no se asigna la canción al video editado”. En la computadora no se pudo reproducir: las 8 canciones de verdad, desde cada uno de sus puntos y con tres largos de video (141 combinaciones), entran siempre (`test/todos-los-puntos.js`). La causa en el iPhone **no está confirmada**; lo que sí se encontró y se cambió:
  - *El archivo de cada canción ahora se guarda una sola vez.* Antes, cada vez que se prendía o apagaba una canción, se le movía o agregaba un punto, o se tocaba “Buscar los mejores”, la app volvía a guardar la canción entera tal como había salido de la memoria del teléfono. En Safari del iPhone eso puede dejar el archivo ilegible: hay un error informado así (WebKit 235687, visto en iOS 13 a 15, todavía abierto y sin respuesta de los ingenieros). Que sea eso lo que pasó en los teléfonos del negocio está **sin confirmar**. Ahora lo que cambia de una canción va en una ficha aparte (`meta:<id>`, tipo `musicmeta`) y el archivo no se toca más. No hace falta migrar nada: las canciones que ya están siguen igual.
  - *Segundo intento y canción de repuesto.* La música se prepara entera antes de armar el video (leerla, mezclarla y pasarla a AAC). Si falla, la app vuelve a traer esa canción de la memoria del teléfono y prueba de nuevo; si tampoco sale, pone otra canción prendida. Hasta 3 intentos, y en los reintentos no se decodifica una canción larga entera. Solo si nada funciona el video sale sin música, y lo dice.
  - *Un video mudo ya no pasa por bueno.* Si el codificador de audio “termina bien” pero no devuelve audio, antes el video quedaba anotado como con música; ahora cuenta como falla. Y al terminar se revisa que el archivo tenga de verdad su pista de música.
  - *El teléfono cuenta qué pasó.* Cada video anota si la música entró a la primera, en un segundo intento o con otra canción, y por qué falló la primera. Se ve al abrir el video en la Galería y, todo junto, en Preparar evento → Este teléfono (avanzado) → Estado del teléfono (“Música en los últimos N videos: …”, con el motivo de cada uno sin música).
  - *Botón “🔎 Revisar que las canciones se lean bien”* (Preparar evento → Música): prueba cada canción prendida como si fuera a armar un video y dice cuáles no se pueden leer. Esas se borran con 🗑 y se traen de nuevo.
  - Pendiente: el aviso de “subido a Drive” (función en prueba, con el puente) todavía vuelve a guardar el video entero; conviene pasarlo a una ficha aparte antes de usarlo.
  - Pruebas: `test/musica-segura.js` (simula cada falla; rompiendo a propósito cada protección, la prueba falla).
  - Para confirmar la causa hace falta lo que diga el teléfono: la captura de “Música en los últimos videos” y el resultado de “Revisar que las canciones se lean bien”.
- **Compartir de a 6 videos por tanda** (v26): al compartir varios desde Galería (a Drive, a Archivos, por AirDrop o WhatsApp: es el mismo botón) cada tanda lleva hasta 6 videos; antes eran 5. Además se subió el tope de peso de la tanda de 60 a 200 MB: con el de antes, un video normal de “rápido y después lento” (unos 24 MB) cortaba la tanda en 2 videos, y ahora seis videos de calidad Normal de hasta 45 segundos entran siempre. Los videos pesados (calidad Alta o muy largos) siguen saliendo en tandas más chicas, y uno solo que pase el tope sale igual, solo. No se midió en un iPhone cuánto aguanta: si con 6 la app se cierra al compartir, se eligen menos a mano y se bajan `BATCH_MAX` y `BATCH_BYTES` en `js/app.js`. El botón ahora dice “(1 video)” cuando la tanda es de uno. Prueba: `test/galeria-compartir.js` (ahora también con videos de peso real).
- **Volver a editar varios videos ya editados, de una vez** (v25): en Galería → Editados, “Elegir varios (para compartirlos o volver a editarlos)” → se tocan los videos (o “Elegir estos” en un evento) → “✨ Volver a editar N videos”. La app busca el video sin editar de cada uno y los edita uno atrás del otro con lo que tenga puesto el evento ahora (texto, marco, velocidades y música); siempre parte del original, nunca del que ya estaba editado. No borra ni reemplaza nada: salen videos nuevos y los de antes quedan marcados “rehecho”. Si se eligen el viejo y el nuevo del mismo video se hace uno solo; los que ya se rehicieron se saltean (si se corta por la mitad, se eligen de nuevo y sigue con los que faltan); y al final avisa a cuáles no se pudo porque no tienen guardado su original (pasa si el teléfono tenía poco lugar al grabar, o si se borró). De a uno: al abrir un editado aparece “✨ Volver a editar este video”. Desde esta versión cada video grabado anota cuál es su original; para los grabados antes se busca por la hora del nombre (el original se nombra apenas se guarda su editado: misma hora o pocos segundos más), y si no hay uno seguro no se adivina. “Elegir estos” marca primero los que faltan (compartir o rehacer) y con otro toque suma el resto del grupo, por ejemplo los ya compartidos. Editar varios desde “Sin editar” sigue como estaba (v19). Prueba: `test/reeditar.js` (graba 4 videos seguidos con la cámara de prueba).
- **Galería sin esperas al pasar de Editados a Sin editar** (v24): antes, cada vez que se cambiaba de pestaña (o se abría o cerraba un evento, o se volvía de mirar un video) la galería leía de nuevo del teléfono todos los videos y todo lo guardado, canciones incluidas, y volvía a cargar cada foto. Ahora lee una vez al entrar y solo vuelve a leer cuando cambió algún video (uno nuevo, uno borrado, uno editado) o cuando la app estuvo en segundo plano. Las fotos de vista previa de los videos de antes de la v22 se siguen armando aunque se cambie de pestaña (antes arrancaban de nuevo en cada cambio y solo se hacían las de la pestaña que se estaba mirando): lo que se ve pasa adelante y lo demás se termina por atrás; los eventos cerrados siguen sin gastar nada hasta abrirlos. La línea de arriba de la galería avisa cuántas faltan (“armando las fotos de vista previa: faltan 12”) y, si a algún video no se le pudo armar, cuántos y por qué. La versión de la app ahora se ve en Preparar evento → Este teléfono → Estado del teléfono. Probado en la computadora (`test/galeria-rapida.js`); la velocidad real en el iPhone no se pudo medir.
- **Flash mientras graba** (v23): en Preparar evento → Este teléfono → “Flash mientras graba” se elige Apagado (como viene), Titila o Fijo. Usa la linterna de la cámara trasera (la frontal no tiene) y solo mientras dice GRABANDO: no en la cuenta regresiva ni al editar. Titila despacio a propósito, un destello cada 1,2 segundos (0,6 s prendido y 0,6 s apagado): en las partes rápidas del video eso se acelera (a 3×, la velocidad más alta, quedan 2,5 destellos por segundo), y más de 3 destellos por segundo puede hacerle mal a una persona con epilepsia fotosensible. La luz se ve en el video. El flash nunca le cuesta un video a nadie: la grabación no espera al flash, los pedidos van de a uno con tiempo límite, si el teléfono lo rechaza no se insiste (avisa una vez en pantalla) y “apagar” siempre es lo último, también con la ✕, el corte con el control, un error o la app en segundo plano. Cada video editado anota qué pasó (se lee en la Galería, en la línea de abajo: “💡 flash: titiló, 14 cambios”, “no anduvo: …”, si la cámara dice tener flash y si cambió de tamaño). Que el teléfono acepte los pedidos no asegura que la luz haya prendido: eso solo se ve mirando el teléfono. La opción queda guardada en el teléfono, no en el evento. No se pudo probar con un flash de verdad (la PC no tiene): hay que hacer un video de prueba en el teléfono antes de usarlo en un evento. Prueba: `test\flash.js`.
- **Vista previa al instante en la galería** (v22): cada video tiene guardada una foto chica (JPEG de 270×480, unos 10 a 30 KB) y la galería muestra esa foto. Antes cargaba cada video entero solo para ver su primer cuadro: en el iPhone los cuadritos quedaban negros un buen rato. Los videos nuevos nacen con su foto (sale del mismo armado, de cuando va un tercio del video: una con texto y efectos para el editado y otra limpia para el original). A los que ya estaban guardados se les hace de a una al abrir su grupo (`videoThumb` en `js/render.js`) y queda guardada para la próxima. Van aparte, en `assets` con `kind: 'thumb'`, y se limpian solas al borrar el video.

- **Galería separada por evento y por hora** (v21): los videos van en grupos, del más nuevo al más viejo. Empieza un grupo nuevo cuando cambia el evento (su nombre o el texto que llevaban los videos: cada video guarda `event` y `label` al grabarse) o cuando pasan más de 2 horas sin grabar. No se corta por el día: una fiesta que pasa la medianoche es un solo grupo. Así dos eventos seguidos, a 20 minutos, quedan separados si tienen distinto texto, y un evento con una pausa corta queda junto. Adentro de cada grupo los videos van separados por hora. Solo el grupo más nuevo arranca abierto (los demás no cargan sus videos hasta tocarlos: la galería abre más rápido). Al elegir varios, cada grupo y cada hora tienen su **Elegir estos**, y “Todos” elige solo lo que se ve. Los videos de versiones anteriores no tienen el evento anotado: se saca del nombre del archivo. Prueba: `test\galeria-grupos.js`.
- **Con qué entró la música** (v20): cada video anota además por qué camino se le puso la música (`audioPath`) y, si lo armado quedó en silencio, se reintenta con la canción entera y si sigue mudo se avisa en vez de darlo por bueno.

- **Texto centrado y sin cortarse** (v19): al arrastrar el texto o un adorno cerca del medio se pega solo al centro y aparece una línea guía rosa (el mismo imán del armado de marcos de la fotocabina, 12 px); también hay un botón **Centrar el texto**. A los costados hace tope: el texto nunca pasa de un margen del 3 %, y si con ese tamaño no entra a lo ancho se achica lo justo. Se mide la tinta real de las letras (en las cursivas la primera y la última se salen de su casillero: por eso se cortaban). Todo en `drawOverlay`, así la vista previa y el video quedan iguales.
- **Videos sin música, a la vista** (v19): cada video editado guarda qué canción llevaba y si de verdad quedó (`music`, `audio`, `audioError`). En la Galería los mudos se ven marcados **🔇 sin música** y al abrirlos dice por qué (no había ninguna canción prendida, o la canción falló).
- **Editar varios originales de una vez** (v19): Galería → **Sin editar** → **Elegir varios** → **✨ Editar N videos con lo del evento**. Los edita uno atrás del otro con el texto, el marco, las velocidades y la música del evento. No borra ni reemplaza nada. Si uno sale sin su música, se frena ahí y dice por qué; si no hay ninguna canción prendida, avisa antes de empezar. Los que ya se editaron así quedan marcados **✓ ya editado** y se saltean, así que si se corta por la mitad se vuelve a tocar y sigue.
- **Boomerang con lento y rápido** (v19): estilo nuevo que recorre la grabación **entera** hacia adelante (normal, lento, rápido) y después lo mismo hacia atrás. Su armado es “de una sola pasada”: cada parte sigue donde terminó la anterior, se elige la velocidad y dónde termina, y nunca queda un pedazo sin usar. El armado libre de antes (elegir a mano qué pedazo usa cada parte) sigue estando, y ahora avisa si deja parte de la grabación afuera. La música va siempre a su velocidad normal. Prueba de todo esto: `test\v19.js`.

- **Bajar mis canciones** (v18): cada teléfono baja solo todas las canciones completas desde **Preparar evento → Música → Bajar mis canciones**. Están publicadas **cifradas** en un repositorio aparte (`booth360-musica`, al lado de la app): cada canción es un archivo con nombre al azar (AES-256-GCM) y la lista con los nombres también va cifrada, así que lo publicado no le sirve a nadie sin la clave. **La clave no está en la app** (la app es pública: si estuviera adentro, cualquiera podría abrir las canciones): se escribe una sola vez en cada teléfono y queda guardada solo ahí (`booth360.musicKey`, fuera de la configuración y de los eventos). En la PC: `node herramientas\cifrar-musica.js "G:\MiFotocabina\Musica 360" "G:\MiFotocabina\Booth360 musica"` y después se sube esa carpeta; al repetirlo solo se cifran las canciones nuevas y los teléfonos solo bajan las que les faltan. La clave queda en `Musica 360\clave de musica.txt` (no se publica). El archivo `.musica360` sigue sirviendo para cargarlas sin internet. Prueba: `test\nube.js`.

- **Todas las canciones de una vez** (v17): `node herramientas\armar-musica.js "G:\MiFotocabina\Musica 360"` junta las canciones completas de la carpeta en un solo archivo `Canciones JUALBE.musica360`, con los puntos fuertes y la forma de onda ya calculados en la PC. Ese archivo se pasa una vez a cada teléfono (WhatsApp, Drive, AirDrop) y se trae desde **Preparar evento → Música → Traer todas mis canciones**. Solo agrega canciones: no toca el evento, saltea las que ya están y apaga (sin borrar) los cortes viejos de esas mismas canciones. Cuando hay canciones nuevas se arma el archivo otra vez y se vuelve a traer. Las canciones no van en la app publicada: es pública y la música tiene dueño.
- **Canciones completas sin cargar el teléfono** (v17): de un MP3 largo se decodifica solo el tramo que usa el video (`decodeMusicWindow` en `js/audio.js`) en vez de la canción entera (unos 80 MB de memoria), y la forma de onda de cada canción queda guardada en lugar de recalcularse cada vez que se abre Música. Prueba: `test\canciones.js`.

- **Pantallas nuevas, pensadas para el personal**: el inicio tiene solo el evento, **Grabar 360** y **Galería y compartir**. Todo lo demás pasó a **Preparar evento**, con seguro (hay que dejarlo apretado).
- **Colores por función**: rosa = la acción de la pantalla (una sola), gris con borde = acciones comunes, texto subrayado = lo que se usa poco, rojo sin relleno = borrar, turquesa = lo que está elegido o prendido.
- **Evento = perfil**: siempre hay un evento elegido y los cambios se guardan solos en él (ya no hay botón “Guardar”).
- **Opciones juntadas**: sombra y borde → “Resalte”; “mostrar texto” → texto vacío = sin texto; marco y cierre con logo → “Elegir / Quitar”; resolución y peso → “Calidad Normal / Alta”. Quedaron fijas en su valor bueno: suavizado de la cámara lenta, fundidos de la música, canciones por turno, guardar en la galería.
- **Duración y velocidades**: una barra de colores muestra cuánto dura cada parte rápida, normal o lenta del video final; estilo nuevo de una sola pasada (“Rápido, lento y rápido”) y “Armarlo a mi medida” (cuánto va rápido, cuánto lento y qué parte de la grabación usa cada una).
- **Varios puntos por canción**: a cada canción completa la app le busca hasta 4 puntos fuertes (la parte con más energía, donde entra el estribillo o el ritmo, el arranque si ya es fuerte; `js/highlights.js`) y cada video usa uno distinto al azar, sin repetir hasta usarlos todos y sin poner la misma canción dos veces seguidas. Con 5 canciones son unas 20 opciones. En Música se ven sobre la onda, se escuchan, se mueven, se agregan o se quitan. `herramientas\armar-evento.js` hace lo mismo en la PC: un corte de 50 s por punto. (Instagram no publica sus puntos sugeridos: estos se calculan escuchando la canción.) Prueba: `test\puntos.js`.
- **Para cuidar la batería** (Este teléfono, avanzado): el video del resultado se cierra solo si nadie toca nada (1 minuto de fábrica) y, si la app no se usa (2 minutos de fábrica), la pantalla queda negra y trabada con un candado hasta deslizar; se apaga la cámara (salvo que se esté esperando el giro) y el control Bluetooth o el giro la despiertan. No bloquea el teléfono. Prueba: `test\descanso.js`.
- **Protección de los videos**: lo grabado se guarda en el teléfono antes de editarlo. Si la app se cierra o se bloquea la pantalla en medio de la edición, el video queda en Galería → Sin editar (marcado “sin terminar”), el inicio lo avisa y se termina con “Editar este video”. Mientras graba y edita, la app le pide al teléfono que no apague la pantalla.
- **Editar un video después**: cualquier video sin editar de la galería, o uno elegido del teléfono (“Editar un video que tengo en el teléfono”, al pie de la galería), se edita con lo del evento elegido y queda guardado como editado.
- **La ✕ de la cámara cancela** la cuenta regresiva o la grabación en curso (no se guarda nada). **La cámara no se cierra entre videos** (se apaga recién en el descanso), para que el iPhone no vuelva a pedir el permiso cada vez. Prueba: `test\proteccion.js`.
- **El original sin editar se guarda siempre**, achicado, mientras se mira el resultado (no hace esperar).
- **Este teléfono (avanzado)**: calidad, cámara trasera o frontal, cámara lenta más fluida (graba a 60 cuadros si el teléfono puede: es lo que hace que la cámara lenta no salte), compartir sola y liberar espacio. Queda guardado en el teléfono y no cambia con el evento.
- Pruebas: `test\recorrido.js` (capturas y medidas de todas las pantallas) y `test\migracion.js` (configuraciones viejas).

## Novedades (noviembre 2026)

- **Misma estética que Mi Fotocabina / Espejo**: fondo casi negro, rosa de acento, botones tipo pastilla y tarjetas
  con degradé. El inicio muestra "Así va a quedar" (una imagen del último video con el filtro, el efecto, el texto,
  los adornos y el marco) y tarjetas para ir directo a Texto e imágenes, Música, Velocidades, Efectos y Galería.
- **Texto, adornos y marco a la vez** (Configuración → 4): un texto, varios adornos (corona, corazón, anillo… o una
  imagen propia en PNG) y un marco PNG de pantalla completa. Cada cosa se toca en la vista previa y se arrastra; con
  dos dedos se agranda o achica. Letras y colores se eligen con un toque.
- **La cámara muestra el texto, los adornos y el marco antes de grabar**, tal como van a quedar.
- **Galería en grilla**: miniaturas de los videos; tocando uno se ve, se comparte o se borra.
- `test\recorrido.js`: hace el recorrido completo (cargar una canción, escribir el texto, sumar y arrastrar una
  corona, cargar un marco, grabar, galería) y deja las capturas en `test\salida\recorrido`.

## Novedades (octubre 2026)

- **Video girado en el iPhone, arreglado**: el iPhone entrega los cuadros de la cámara acostados (como los lee el
  sensor) con una marca de giro; antes se grababan así y el video editado salía girado. Ahora se graban tal como se
  ven en pantalla, y si el teléfono pasa a horizontal en medio de la grabación el clip sigue vertical.
- **Al ritmo de la música** (Configuración → 5, prendido de fábrica): la app busca el pulso de la canción (el bombo,
  las palmas) y corre un poco cada cambio de velocidad y el final del video para que caigan justo sobre un golpe
  (cada borde se mueve como mucho un 30 % de su tramo). Si la canción no tiene un pulso claro (un tema lento, sin
  batería), no toca nada. En el resultado dice "al ritmo (120 BPM)" cuando lo aplicó.
- **Congelar la imagen**: cada tramo de la línea de tiempo puede terminar con la imagen quieta ½, 1 o 2 segundos
  (Configuración → 1 → "Congelar la imagen al final"). Preset nuevo: "Rápido, pausa y lento".
- **Filtros de color** (Configuración → 3): Natural, Blanco y negro, Glam (B y N con contraste), Cálido, Frío,
  Vintage y Vivo. Cambian solo la imagen de la cámara: el texto, el PNG y los efectos quedan con sus colores.
- Solidez: si el iPhone cierra la base de datos con la app en segundo plano, se reabre sola; la cámara no se abre dos
  veces con un doble toque; al grabar se usa el reloj de la cámara (menos cuadros dobles) y, si el codificador se
  atrasa, no se acumulan cuadros en la memoria.
- **Compartir varios videos juntos**: en Galería, "Elegir varios para compartir o subir a Drive" → Todos (o los que quieras) → Compartir. En el iPhone se elige Drive o "Guardar en Archivos". Van en tandas de hasta 6 videos (un toque por tanda), porque con muchos juntos el iPhone cierra la app; si los videos son pesados (calidad Alta o muy largos) la tanda sale más chica, con un tope de 200 MB; los ya compartidos quedan marcados "✓ compartido" y "Los que faltan" elige el resto. Los videos solo viven en el teléfono (no hay nube): compartirlos no los borra de la galería.
- **La música siempre cubre el video y termina con él**: si desde el punto elegido no alcanza la canción, empieza
  antes; si la canción entera es más corta que el video, se repite; si sobra, se corta donde termina el video. Prueba:
  `testmusica-corta.js`.
- **Importar un evento armado** (pantalla de Inicio, debajo del perfil): un archivo `.evento360` hecho en la PC con
  `node herramientasarmar-evento.js "Matiné" "carpeta con las canciones" 35` trae el perfil del evento (sin marco ni
  texto) y sus canciones ya cortadas desde la parte más fuerte, con el volumen parejo. Al importarlo queda elegido, sus
  canciones prendidas y las demás apagadas (no se borran). Las canciones no van en la app publicada: el archivo se pasa
  al teléfono. Prueba: `testevento.js`.
- **Perfiles del evento** (pantalla de Inicio): toda la configuración (texto o PNG, placa final, velocidades, efectos,
  música, salida y nombre del evento) se guarda con un nombre y se cambia con un toque. Sirve para dejar preparados
  los eventos de la noche antes de salir. Las canciones son las mismas para todos los perfiles.
- **Placa final** (Configuración → 4): una imagen con tu logo o la marca del evento aparece al final del video con un
  fundido, de 1 a 4 segundos. La música sigue hasta el final de la placa.
- **Edición casi el doble de rápida**: los cuadros del clip se leen con un solo decodificador (antes se creaba uno por
  cuadro) y el texto se dibuja una sola vez. En una PC de prueba: 41 s de video en 13 s (antes 21 s).
- **Video más parejo y nítido**: se sacaron los saltitos (cuadros repetidos) que aparecían en la cámara lenta en reverso
  y el achicado de la imagen usa el filtro fino. Los efectos ya están en pantalla desde el primer cuadro.
- **Cámara lenta sin "latido"**: a 0,5x cada cuadro sale mezclado parejo (75/25) en vez de alternar uno nítido y uno
  doble. Para la cámara lenta más fluida, grabá a 60 fps si el iPhone lo permite (Configuración → 6).
- **Volumen parejo**: cada canción se lleva sola a -14 LUFS (el volumen de Instagram, TikTok y WhatsApp), con el pico
  por debajo de -2 dB. Una canción bajita y una fuerte salen parecidas, y nada satura.
- **Efectos más lindos**: estrellas y confeti caen hasta abajo y los corazones suben hasta arriba (antes se apagaban a
  mitad de camino); el confeti es más grande y da vueltas.
- **Texto en zona segura**: nunca queda pegado al borde de abajo, donde WhatsApp, Reels y TikTok ponen sus botones.
  La posición de fábrica es un poco más arriba.
- **720 a 5 Mbps** de fábrica (antes 6): WhatsApp lo recomprime igual y así pesa menos y se comparte más rápido.
  Elegí la misma resolución final que la de la cámara: 1080 desde 720 solo agranda la imagen.
- **Aviso de video largo**: si la línea de tiempo deja el video final en más de 30 s, el resumen avisa (ideal 15–25 s
  para que la fila avance).
- **Letras sin internet**: las fuentes del texto vienen dentro de la app (antes se bajaban de Google y, sin conexión,
  los videos salían con otra letra).
- **Abre al instante sin internet**: la app sale de la memoria del teléfono y se actualiza por detrás.
- Arreglos: la memoria ya no se llena con muchas canciones; si el teléfono se queda sin espacio, el video igual se
  muestra y se comparte; ✕ y ⟲ no hacen nada mientras graba o edita; un doble toque del control durante la cuenta
  regresiva ya no corta la grabación a 1 segundo; si el iPhone no deja compartir solo, el botón Compartir late para
  tocarlo; la galería libera los videos al salir; el sonido de la cuenta regresiva se activa con el toque.

## Prueba de calidad (`test\jueces.js`)

Renderiza un video de prueba en varias configuraciones y mide nitidez, cuadros repetidos, suavidad de la cámara lenta,
niveles, volumen (LUFS) y fundidos del audio, que la música arranque en el punto elegido, duración audio/video,
"latido" de la cámara lenta, tiempo de edición (720 y 1080), cuánto se ven los efectos y dónde quedan, y la placa
final. Deja
`test\salida\jueces\informe.md` con los números y cuadros PNG para mirar:
`"..\Código del programa\node_modules\electron\dist\electron.exe" test\jueces.js`.

## Configuración

1. **Velocidades (línea de tiempo)**: presets (Normal, Rápido → lento, Boomerang, Cámara lenta, Épico…) o tramos personalizados. Cada tramo tiene velocidad (0.25x a 3x), dirección (adelante/atrás) y qué parte del clip usa (por ejemplo del 50 % al 100 %). “Reverso” reproduce todo hacia adelante y después hacia atrás. “Suavizar cámara lenta” mezcla cuadros para que el 0.5x se vea fluido.
2. **Video de prueba**: previsualizá la edición con la última grabación o con un video de Archivos.
3. **Efectos animados**: brillos, estrellas que caen, corazones (con color), bokeh, confeti o brillos + corazones, con intensidad 1–3.
4. **Texto superpuesto**: texto con fuente (Great Vibes, Dancing Script, Pacifico, Playfair, Bebas Neue, Montserrat), tamaño, color, sombra, borde y un emoji opcional arriba (👑). Arrastrá el texto en la vista previa para ubicarlo. Si preferís seguir usando tus PNG transparentes de 720×1280, elegí “Imagen PNG”.
5. **Música**: agregá canciones completas (MP3, M4A/AAC, WAV). Para cada una marcás desde qué segundo empieza, tocando o arrastrando la forma de onda; la app usa exactamente la duración del video final, con entrada suave y bajada de volumen al final. Las canciones se eligen al azar o en orden en cada grabación.
6. **Grabación y salida**: duración de la grabación (5–30 s), cuenta regresiva, texto previo, 30 o 60 fps (si el iPhone lo permite desde Safari), resolución de cámara y del video final (720×1280 o 1080×1920), calidad en Mbps, guardar en galería, guardar el original comprimido, abrir “Compartir” automáticamente.

La sección **Estado del dispositivo** muestra qué funciones soporta el navegador y el espacio usado.

## Cómo funciona por dentro

- `js/capture.js`: abre la cámara y graba con `VideoEncoder` un MP4 en el que **cada cuadro es keyframe**, para poder leer cualquier cuadro al instante (reverso y cámara lenta sin esperas).
- `js/render.js`: arma el plan de cuadros según la línea de tiempo, dibuja cada cuadro en un canvas (video + efectos + texto) y lo codifica a H.264 con `mediabunny` (muxer MP4). Si el dispositivo no tiene H.264 usa HEVC/VP9/AV1.
- `js/audio.js`: recorta la canción con Web Audio, aplica fundidos y la codifica a AAC con `AudioEncoder`. Si el navegador no puede codificar AAC, copia los paquetes AAC/MP3 originales sin recodificar.
- `js/effects.js`: partículas deterministas con sprites pre-dibujados.
- `js/overlay.js`: texto (con las fuentes de `fonts/`, incluidas en la app) o PNG a pantalla completa.
- `js/beats.js`: busca el pulso de la canción (tempo y golpes) para acomodar los cambios de velocidad sobre la música.
- `js/db.js`: IndexedDB para música, imágenes, video de prueba y galería.
- `sw.js`: service worker para uso sin conexión.
- `vendor/mediabunny.min.mjs`: librería de muxing/demuxing (licencia MPL-2.0, ver `vendor/mediabunny-LICENSE`).

## Limitaciones conocidas

- Safari limita la cámara web a 30 fps en muchos modelos; la opción de 60 fps se aplica solo si el iPhone lo permite. La cámara lenta a 0.5x con 30 fps se suaviza mezclando cuadros.
- El flash parpadeante durante la grabación no está disponible desde Safari (no hay acceso a la linterna).
- La subida automática a la nube no está incluida (evita gasto de datos). Los originales comprimidos quedan en la galería de la app y se pueden compartir a Archivos/iCloud cuando haya Wi-Fi.
- El video final tarda aproximadamente lo mismo que dura (un video de 30 s se edita en 15–40 s según el iPhone).

## Archivos de prueba (desarrollo)

En esta PC, sin instalar nada (desde la carpeta de la app, con `"..\Código del programa\node_modules\electron\dist\electron.exe"`):
- `test\probar.js`: cámara simulada; graba, edita, prueba el control Bluetooth, el arranque por giro y los perfiles. Deja los MP4 y capturas en `test\salida\funcional`.
- `test\giro.js`: simula la cámara del iPhone (cuadros acostados, y un cambio a horizontal en medio) y revisa que el
  clip quede vertical y derecho.
- `test\ritmo.js`: el detector de pulso (120 BPM y una canción sin pulso), los cambios de velocidad sobre los golpes, la pausa y los filtros de color. Deja todo en `test\salida\ritmo` (`filtros.png` muestra los 7 filtros).
- `test\jueces.js`: la prueba de calidad (ver arriba).


En `test/` (no se sube al hosting) hay un script de Playwright que simula la cámara, graba, edita y verifica el MP4.
