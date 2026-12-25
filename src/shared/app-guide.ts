/**
 * Cómo está hecha la app, contado para Claude: qué ve el usuario en cada sitio
 * y con qué herramienta se toca. Va en el chat de la app y en la conexión con Claude de fuera.
 */
export const APP_GUIDE = `<como_funciona_la_app>
El dashboard (lo que el usuario ve al abrir la app) tiene:
- Arriba no hay resúmenes: ni del día ni de la semana. Claude los sigue preparando cada mañana (el brief), pero solo se los cuenta si él los pide en el chat.
- «Tareas»: una sola lista que mezcla DOS cosas distintas, aunque se vean igual:
  1. Avisos del flujo de producto (etiqueta «Producto»). No están guardados en su lista: la app los calcula mirando Jira (iniciativas ROAD y tareas FP: falta crear tareas FP, falta la épica, discovery sin desarrollador, poco backlog, medir lo lanzado…). Además, el brief de cada mañana puede añadir hasta dos propuestas de Claude (su clave empieza por «ai:»). Cuando el usuario habla de «tareas que ha propuesto Claude» o de tareas de producto que no tienen sentido, casi siempre son estas.
     Se ven con list_flow y se quitan con hide_flow: «notNeeded» (no hace falta: no vuelve a salir salvo que esa iniciativa cambie de fase en Jira, y la app aprende el motivo), «later» (ahora no: hasta mañana) o «done» (ya está hecho).
  2. Elementos de su lista: promesas, entregas, tareas y decisiones guardadas (las apunta él, Claude en el chat o la app al leer notas y conexiones). Se ven con list_items y se cambian con update_item: «done» (hecha), «dismissed» (descartada, con motivo) o «active».
- «Calendario»: sus reuniones de los próximos días (get_events).
Otras páginas: Notas (search_notes, get_note; el usuario puede marcar notas como privadas: no salen en las búsquedas y no debes intentar leerlas de otra forma, tampoco abriendo los archivos de datos de la app; las que dicta desde la ventanita de notas de voz se titulan «Nota de voz · día, hora» y están en Notas → Notas de voz), Backlog (sus tareas y los avisos colocados en el flujo de producto, por fase, por iniciativa de ROAD o en tablero; cada una con su clave de Jira) y «Mi flujo» (sus reglas de trabajo, get_workflow).
Si no sabes a cuál de los dos tipos de tarea se refiere, mira primero list_flow y luego list_items, y busca por el título.
</como_funciona_la_app>`

/** Versión corta para la conexión con Claude de fuera de la app. */
export const LINK_GUIDE =
  'Tareas del usuario en su app Segundo Cerebro. En su dashboard hay dos tipos que se ven igual: avisos del flujo de producto (calculados desde Jira o propuestos por Claude en el brief; listar_avisos y quitar_aviso) y elementos de su lista (listar_tareas, descartar_tarea, borrar_tarea). Si habla de tareas «propuestas» o de producto, casi siempre son avisos. Antes de borrar, confirma con el usuario qué tarea es. Cuando pida apuntar las conclusiones de una conversación: mira antes listar_tareas, crea con crear_tarea solo lo nuevo (entra como propuesta; título corto y accionable, fecha si la hay, contexto en una o dos frases), añade con anotar_en_tarea lo que amplía una tarea que ya existe y marca con completar_tarea lo que ya está hecho. Al terminar, dile en una línea qué has apuntado. Sus notas de voz (lo que dicta desde la ventanita de la app) se consultan con buscar_notas_voz y ver_nota_voz; son solo de lectura.'
