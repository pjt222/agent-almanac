---
name: verify-agent-output
description: >
  Valida entregables y construye rastros de evidencia cuando el trabajo pasa
  entre agentes. Cubre la especificación del resultado esperado antes de la
  ejecución, la generación de evidencia estructurada durante la ejecución, la
  validación de entregables contra anclas externas después de la ejecución,
  los recibos de finalización para efectos secundarios externos, las
  comprobaciones de fidelidad para salidas comprimidas o resumidas, la
  clasificación de límites de confianza y los informes de desacuerdo
  estructurado cuando falla la verificación. Usar al coordinar flujos de
  trabajo multiagente, al revisar transferencias entre agentes, al producir
  salidas de cara al exterior, al confirmar que una publicación, un mensaje,
  una actualización de registro o un pago llegó realmente a su destino, o al
  auditar si el resumen de un agente representa fielmente su material fuente.
license: MIT
allowed-tools: Read Write Edit Bash Grep Glob
metadata:
  author: Philipp Thoss
  version: "2.1"
  domain: general
  complexity: intermediate
  language: multi
  tags: verification, trust, evidence-trail, deliverable-validation, inter-agent, quality-assurance
  locale: es
  source_locale: en
  source_commit: 883abb8d6
  fence_basis_commit: 883abb8d6
  translator: claude-opus-5-6
  translation_date: 2026-12-22
---

# Verificar la Salida del Agente

Establecer una entrega verificable entre agentes. Cuando un agente produce una salida que otro agente consume — o en la que confía un humano — la transferencia necesita más que un "parece bien". Esta habilidad codifica la práctica de definir expectativas comprobables antes de que comience el trabajo, generar evidencia como efecto secundario de hacer el trabajo y validar los entregables contra anclas externas en lugar de recurrir a la autoevaluación. El principio central: la fidelidad no puede medirse internamente. Un agente no puede verificar de forma fiable su propia salida comprimida; la verificación requiere un punto de referencia externo.

## Cuándo Usar

- Un flujo de trabajo multiagente transfiere entregables de un agente a otro
- Un agente produce una salida de cara al exterior (informes, código, despliegues) en la que confiará un humano
- El entregable es un cambio en otro sistema (una publicación realizada, un mensaje enviado, un registro actualizado, un pago efectuado), donde una respuesta satisfactoria de la herramienta solo demuestra que la solicitud fue aceptada
- Un agente resume, comprime o transforma datos y el resumen debe representar fielmente la fuente
- Un patrón de coordinación de equipo requiere la validación estructurada de las transferencias entre miembros
- Se necesita establecer límites de confianza — decidir qué requiere verificación y en qué se puede confiar
- Se requiere un rastro de auditoría para cumplimiento normativo o reproducibilidad

## Entradas

- **Requerido**: El entregable a verificar (archivo, artefacto, informe o salida estructurada)
- **Requerido**: La especificación del resultado esperado (qué significa "terminado")
- **Opcional**: El material fuente (para comprobaciones de fidelidad de resúmenes o transformaciones)
- **Opcional**: Clasificación del límite de confianza (`cross-agent`, `external-facing`, `internal`)
- **Opcional**: Profundidad de la verificación (`spot-check`, `full`, `sample-based`)
- **Opcional**: Para un efecto secundario externo, el siguiente actor y la superficie de lectura que este consulta (Paso 3.5)

## Procedimiento

### Paso 1: Definir la Especificación del Resultado Esperado

Antes de que comience la ejecución, poner por escrito qué significa "terminado" como un conjunto de condiciones concretas y comprobables. Evitar criterios subjetivos ("buena calidad") en favor de afirmaciones verificables.

Categorías de condiciones comprobables:

- **Existencia**: El archivo existe en la ruta, el endpoint responde, el registro está presente en la base de datos
- **Forma**: La salida tiene N columnas, el JSON se ajusta al esquema, la función tiene la firma esperada
- **Contenido**: El valor está dentro del rango, la cadena coincide con el patrón, la lista contiene los elementos requeridos
- **Comportamiento**: La suite de pruebas pasa, el comando termina con código 0, la API devuelve el código de estado esperado
- **Consistencia**: El hash de la salida coincide con el hash de la entrada, el recuento de filas se conserva tras la transformación, los totales cuadran

Hay un ejemplo de especificación en [references/EXAMPLES.md](../../../../skills/verify-agent-output/references/EXAMPLES.md#expected-outcome-specification).

**Esperado:** Una especificación escrita con al menos una condición comprobable por entregable. Cada condición es verificable por máquina (puede comprobarse mediante un script o un comando, no solo leyendo y juzgando).

**En caso de fallo:** Si el resultado esperado no puede formularse de manera concreta, la propia tarea está insuficientemente especificada. Cuestionar la definición de la tarea y pedir que se precise antes de continuar — las expectativas vagas producen trabajo no verificable.

### Paso 2: Generar el Rastro de Evidencia Durante la Ejecución

A medida que avanza el trabajo, emitir evidencia estructurada como efecto secundario de hacer el trabajo. El rastro de evidencia no es un paso de verificación separado — lo produce la propia ejecución.

Tipos de evidencia a capturar: tiempos, sumas de verificación, resultados de pruebas, un resumen de diferencias y versiones de las herramientas ([registro de ejemplo](../../../../skills/verify-agent-output/references/EXAMPLES.md#evidence-record)).

Los comandos prácticos para generar cada tipo de evidencia están en [references/EXAMPLES.md](../../../../skills/verify-agent-output/references/EXAMPLES.md#evidence-commands).

**Esperado:** Un directorio `evidence/` (o un registro estructurado) que contiene al menos sumas de verificación y tiempos de cada artefacto producido. La evidencia se genera como parte del trabajo, no se reconstruye a posteriori.

**En caso de fallo:** Si la generación de evidencia interfiere con la ejecución, capturar lo que sea posible sin bloquear el trabajo. Como mínimo, registrar las sumas de verificación de los archivos al finalizar — esto permite la verificación posterior aunque no se haya capturado evidencia en tiempo real.

### Paso 3: Validar los Entregables Contra los Resultados Esperados

Después de la ejecución, comprobar el entregable contra la especificación del Paso 1. Usar anclas externas — suites de pruebas, validadores de esquema, sumas de verificación, recuentos de filas — en lugar de preguntarle al agente productor "¿es esto correcto?"

Los comandos para cada categoría están en [references/EXAMPLES.md](../../../../skills/verify-agent-output/references/EXAMPLES.md#validation-commands).

**Esperado:** Todas las comprobaciones pasan. Los resultados se registran como salida estructurada (PASS/FAIL por condición) junto con el rastro de evidencia del Paso 2.

**En caso de fallo:** No aceptar en silencio resultados parcialmente satisfactorios. Cualquier FAIL activa el proceso de desacuerdo estructurado del Paso 6. Registrar qué comprobaciones pasaron y cuáles fallaron — los resultados parciales siguen siendo evidencia valiosa.

### Paso 3.5: Verificar los Efectos Secundarios Externos con un Recibo de Finalización

Cuando el entregable es un cambio en otro sistema, no hay ningún archivo del que calcular un hash, y una respuesta satisfactoria de la herramienta solo demuestra que la solicitud fue aceptada. Tratar toda acción externa como dos fases: la escritura y una lectura independiente del estado resultante a través de la superficie de lectura que usará el siguiente actor.

1. Antes de la escritura, elegir el peldaño que necesita el efecto (`target_level`: `visible` o `usable_by_actor`, nunca `accepted`, según su límite de confianza del Paso 5), y nombrar el siguiente actor, la superficie de lectura a través de la cual se lee ese peldaño y el dominio de fallo del que la lectura debe ser independiente (ruta de escritura, ruta de lectura, dependencias compartidas).
2. Establecer `effect`: `write` para una creación o una actualización, `removal` para un borrado o una revocación. Después, leer el destino a través de esa superficie de lectura y conservar `prior_hash`: sus campos canónicos antes de la escritura (en una eliminación, los del objeto que está a punto de desaparecer), con el hash calculado como en el subpaso 3, o `null` si todavía no existe ningún objeto.
3. Escribir, y conservar el recibo de escritura y un `intent_hash`: un hash de los campos canónicos que se pretendía escribir, normalizados según el esquema del destino. Una eliminación no escribe campos, por lo que su `intent_hash` es `null`.
4. Volver a leer el destino a través de esa superficie de lectura y calcular el hash de los mismos campos tal como están ahora, normalizados de la misma manera (`canonical_hash`). Si es igual a `intent_hash`, el destino contiene lo que se pretendía; si es igual a `prior_hash`, sigue mostrando el estado anterior a la escritura. En una eliminación, leer el propio id: la evidencia es la respuesta directa del destino de que el id ya no existe (Resultados de la comprobación), no un hash, y `canonical_hash` abarca lo que la lectura aún devuelva, o es `null`.
5. Registrar como `claim_level` el peldaño más alto que ha alcanzado la evidencia, y como `check` lo que encontró la última lectura.

| Peldaño | Significado | Se alcanza únicamente mediante |
|---|---|---|
| `accepted` | El transporte respondió con éxito, también en una eliminación | El recibo de escritura |
| `visible` | El objeto y sus campos canónicos existen en el destino; en una eliminación, el destino responde directamente que el id ya no existe | Una lectura independiente a través de una superficie de lectura del observador identificada por su nombre |
| `usable_by_actor` | La propia superficie de lectura del siguiente actor lo muestra; en una eliminación, esa superficie de lectura responde que el id ya no existe | Una lectura a través de la superficie de lectura de ese actor |

<!-- outcome-vocabulary:begin - byte-identical in verify-agent-output and record-negative-evidence, pinned by scripts/test/outcome-vocabulary.test.js -->
**Resultados de la comprobación.** Lo que afirma un registro y lo que se encontró al comprobar esa afirmación son campos separados. La comprobación se registra con uno de cinco resultados, los mismos en `verify-agent-output` y `record-negative-evidence`:

| `outcome` | Significado |
|---|---|
| `verified` | La comprobación se ejecutó y encontró evidencia positiva a favor de la afirmación |
| `failed` | La comprobación se ejecutó y encontró evidencia que contradice la afirmación |
| `unresolvable` | La comprobación se ejecutó, pero no pudo resolver lo que nombra el registro (un id, una superficie de lectura, una regla) |
| `absent` | La comprobación se ejecutó en el lugar nombrado y no encontró nada del efecto afirmado |
| `not_checked` | No se ha ejecutado ninguna comprobación contra una fuente ajena al propio relato del actor |

```yaml
check:
  outcome: not_checked   # verified | failed | unresolvable | absent | not_checked
  checked_by: null       # who ran the check
  at: null               # when it ran
  evidence: null         # the value or line the outcome rests on
```

Lo que cuenta es de dónde procede la evidencia, no quién la lee: `verified`, `failed`, `unresolvable` y `absent` se apoyan en una fuente ajena al propio relato del actor (la relectura del destino, el registro de una puerta de control, el libro de ejecuciones de un planificador), y lo que el actor informa sobre sí mismo (su propio registro, memoria o resumen) es `not_checked`. Un `verified` necesita que se haya visto algo, así que una ausencia confirmada es `absent`, nunca `verified`; en una eliminación, la respuesta directa del destino de que este id ya no existe es esa evidencia positiva: un 410 o una entrada de revocación, o un 404 de una ruta de lectura que responde 404 solo para ids inexistentes, nunca para accesos denegados. Nunca asimilar `absent` o `not_checked` a `failed` o `verified`: no encontrar nada no contradice nada, y una afirmación sin comprobar no ha superado la comprobación.

Estos cinco valores, que se mantienen separados de lo que afirma un registro, siguen una lista propuesta en un comentario del issue #649 de agent-almanac.
<!-- outcome-vocabulary:end -->

`claim_level` sube a un peldaño únicamente con una lectura `verified` de ese peldaño, y el recibo está completo cuando es igual a `target_level`. Hasta entonces, el recibo está en el estado `written_pending_observer_visibility`: una comprobación indica `not_checked` o `absent` (o `verified` a través de una ruta que no es independiente, según el "En caso de fallo" de más abajo), y el recibo lleva una fecha límite (`expires_at`) y una `expiry_action`: `observe` para observar de nuevo, `draft` para redactar una corrección, `ask` para preguntar a un humano, o `abort` para abandonar; nunca una reescritura a ciegas.

En un recibo, cada resultado tiene un único tratamiento, tanto en `check` como en `witness_check`. `absent` dentro del plazo está pendiente: una lectura que no encuentra ningún objeto (un 404 sobre un id creado), o que solo encuentra el estado registrado antes de la escritura (`canonical_hash` igual a `prior_hash`, como en una réplica retrasada), es `absent`, no `failed`; en una eliminación, solo la respuesta directa descrita arriba es `verified`, de modo que un 404 de cualquier otra ruta de lectura, o el objeto encontrado todavía sin cambios, es `absent`. `failed` es un estado que el retraso no puede explicar: tras una creación o una actualización, una lectura que no coincide ni con `prior_hash` ni con la intención (contenido equivocado, destino equivocado); en una eliminación, el objeto encontrado con cambios pero no revocado; o el estado que recoge un `prior_hash` no nulo cuando sigue apareciendo después de `expires_at`: detenerse e informarlo (Paso 6). `unresolvable` significa que la lectura no pudo realizarse en absoluto (un id mal formado, una superficie de lectura que da error o deniega el acceso): informarlo como el metafallo del Paso 6, no como pendiente. Un recibo que en `expires_at` sigue en `absent` o `not_checked` ejecuta su `expiry_action`, y el informe indica cuál de los dos era.

```yaml
completion_receipt:
  intended_effect: "publish comment on post 4711"
  effect: write                    # write | removal
  next_actor: "human reader of the thread"
  observer_surface: "GET /posts/4711/comments (public read path)"
  witness_failure_domain:
    writer_path: "POST /comments (authenticated session)"
    read_path: "public CDN read"
    shared_dependencies: ["API gateway"]
  write_receipt: {id: "c-123", returned_at: "2026-08-18T12:19:41Z"}
  prior_hash: null                 # the fields before the write; null: no object yet
  intent_hash: "sha256:..."
  canonical_hash: "sha256:..."
  target_level: visible            # visible | usable_by_actor
  claim_level: visible             # the rung reached so far
  check:
    outcome: verified
    checked_by: "orchestrator"
    at: "2026-08-18T12:20:00Z"
    evidence: "c-123 listed; canonical fields match the intent"
  expires_at: "2026-08-18T12:25:00Z"
  expiry_action: ask               # observe | draft | ask | abort
```

**Independencia del testigo.** Una lectura es independiente únicamente del dominio de fallo que se ha nombrado. Usar un testigo externo a la plataforma cuando un fallo compartido por las propias superficies de lectura de esta pudiera simular la finalización de un movimiento de dinero, un borrado irreversible, un cambio de identidad o de acceso, o un compromiso público. La pregunta decisiva: si la plataforma mintiera de forma coherente en todas sus superficies de lectura, ¿aún sería posible reintentar o deshacer con seguridad? Registrar ese testigo como `witness_surface` y `witness_check` (los cuatro campos de `check`), junto a la respuesta de la propia plataforma en `check`: en un borrado irreversible, `check` contiene la respuesta directa del destino de que el id ya no existe, y `witness_check`, una lectura externa que muestra con el mismo criterio que ya no existe. `claim_level` alcanza `target_level` únicamente cuando ambas son `verified`; cada lectura conserva su propio resultado.

**Disciplina de reintentos.** Reintentar la observación libremente dentro del plazo. Reintentar la escritura únicamente con una autorización nueva o una demostración de idempotencia. Cuando vence `expires_at`, ejecutar la `expiry_action` en lugar de reenviar. Ejemplos desarrollados: [references/EXAMPLES.md](../../../../skills/verify-agent-output/references/EXAMPLES.md).

**Esperado:** Cada efecto secundario externo tiene un recibo que nombra su `effect`, el siguiente actor, la superficie de lectura del observador y el dominio de fallo, con `prior_hash`, `target_level`, `claim_level` y `check` (y `witness_check` cuando se requiera) registrados por separado.

**En caso de fallo:** Si no existe ninguna ruta de lectura independiente, una lectura a través de la propia ruta de escritura también registra lo que encontró como `check`, pero `claim_level` se queda en `accepted`, porque un peldaño superior necesita una lectura independiente. Nunca informar el efecto como realizado, y nombrar la superficie de lectura que falta en el desacuerdo estructurado (Paso 6).

### Paso 4: Ejecutar Comprobaciones de Fidelidad en Salidas Comprimidas

Cuando un agente resume, comprime o transforma datos, la salida es más pequeña que la entrada por diseño. Un resumen no puede verificarse leyendo solo el resumen — hay que compararlo con la fuente. Usar comprobaciones puntuales basadas en muestras para verificar la fidelidad.

Procedimiento:

1. Seleccionar una muestra aleatoria del material fuente (3-5 elementos para comprobaciones puntuales, 10% para comprobaciones exhaustivas)
2. Para cada elemento de la muestra, verificar que está representado con exactitud en la salida comprimida
3. Buscar contenido inventado — elementos de la salida que no tienen fuente

Una versión en shell de estas tres comprobaciones está en [references/EXAMPLES.md](../../../../skills/verify-agent-output/references/EXAMPLES.md#fidelity-spot-check).

Para resúmenes de texto en los que no es posible una coincidencia exacta, verificar las afirmaciones clave:

- Las estadísticas citadas coinciden con los datos fuente
- Las entidades mencionadas por su nombre en el resumen existen en la fuente
- Las afirmaciones causales o las clasificaciones están respaldadas por los datos subyacentes
- En el resumen no aparece ningún elemento que esté ausente de la fuente

**Esperado:** Todos los elementos de la muestra están representados con exactitud. No se detecta contenido inventado. Las estadísticas clave del resumen coinciden con los valores calculados a partir de la fuente.

**En caso de fallo:** Si las comprobaciones de fidelidad fallan, no se puede confiar en el resumen. Informar las discrepancias específicas usando el formato de desacuerdo estructurado del Paso 6. El agente productor debe volver a derivar el resumen desde la fuente, no parchear la salida existente.

### Paso 5: Clasificar los Límites de Confianza

No todo necesita verificación. La verificación excesiva tiene su propio costo — ralentiza la ejecución, aumenta la complejidad y puede crear una falsa confianza en el propio proceso de verificación. Clasificar las salidas por nivel de confianza para concentrar el esfuerzo de verificación donde importa.

Clasificación de los límites de confianza:

| Límite | Verificación Requerida | Ejemplos |
|---|---|---|
| **Transferencia entre agentes** | Sí — siempre | El Agente A produce datos que el Agente B consume; un miembro del equipo pasa un entregable al líder |
| **Salida de cara al exterior** | Sí — siempre | Informes entregados a humanos, código desplegado, paquetes publicados, respuestas de API |
| **Efecto secundario externo, reversible** | Sí — recibo de finalización | Un borrador guardado, una etiqueta añadida, una reacción publicada |
| **Efecto secundario externo, irreversible** | Sí — recibo con un testigo externo | Dinero transferido, datos borrados, acceso concedido, un compromiso público |
| **Comprimido/resumido** | Sí — basada en muestras | Cualquier salida que sea más pequeña que su entrada por diseño (resúmenes, agregaciones, extractos) |
| **Intermedio interno** | No — basta con registrar sumas de verificación | Archivos temporales, resultados de cálculos intermedios, estado interno entre pasos |
| **Operaciones idempotentes** | No — verificar una vez | Escrituras de archivos de configuración, transformaciones deterministas, funciones puras con entradas conocidas |

Aplicar la verificación de forma proporcional:

- **Transferencias entre agentes**: Validación completa contra la especificación del resultado esperado (Paso 3)
- **Salidas de cara al exterior**: Validación completa más comprobaciones de fidelidad si están resumidas (Pasos 3-4)
- **Efectos secundarios externos** (Paso 3.5): si son reversibles, fijar como peldaño necesario al menos `visible` y releer el id y un campo crítico; si son irreversibles, fijar `usable_by_actor` y releer el destino, el hash del contenido, el estado visible para el actor y la marca de tiempo, en `check` y en un `witness_check` externo
- **Intermedios internos**: Registrar solo sumas de verificación (Paso 2) — verificar bajo demanda si falla algo en una etapa posterior
- **Operaciones idempotentes**: Verificar en la primera ejecución, confiar en las repeticiones

**Esperado:** Cada entregable del flujo de trabajo está clasificado en una de las categorías de límite de confianza. El esfuerzo de verificación se concentra en los límites entre agentes y de cara al exterior.

**En caso de fallo:** Ante la duda, verificar. El costo de la falsa confianza (aceptar una salida incorrecta) casi siempre supera el costo de una verificación innecesaria. Verificar por defecto y relajar la exigencia únicamente cuando haya evidencia de que un límite es seguro.

### Paso 6: Informar Desacuerdos Estructurados en Caso de Fallo

Cuando la verificación falla, producir un desacuerdo estructurado en lugar de aceptar o rechazar en silencio la salida. Un desacuerdo estructurado permite actuar sobre el fallo — le dice al agente productor (o al humano) exactamente qué se esperaba, qué se recibió y dónde está la brecha.

Abrir el informe con `verification_result: FAIL`, el `deliverable` y un `timestamp`. En `failures`, registrar cada `check` fallido con sus valores `expected` y `actual`, una `severity` y una `note`; enumerar en `passes` las comprobaciones que pasaron, y terminar con una `recommendation` ([informe de ejemplo](../../../../skills/verify-agent-output/references/EXAMPLES.md#disagreement-report)).

Principios clave para informar desacuerdos:

- **Ser específico**: "3 puntuaciones negativas encontradas en las filas 42, 187, 301" en lugar de "algunos valores son incorrectos"
- **Incluir tanto lo esperado como lo real**: La brecha entre ambos es lo que importa
- **Clasificar la gravedad**: `error` (bloquea la aceptación), `warning` (aceptar con reservas), `info` (anotado para que conste)
- **Recomendar una acción**: Corregir y volver a ejecutar, aceptar con reservas o rechazar por completo
- **Nunca aceptar en silencio**: La confianza social ("el otro agente dijo que está bien") es un vector de ataque. Confiar en la evidencia, no en la afirmación.

**Esperado:** Cada fallo de verificación produce un desacuerdo estructurado con al menos: la comprobación que falló, el valor esperado, el valor real y una clasificación de gravedad.

**En caso de fallo:** Si falla el propio proceso de verificación (p. ej., el script de validación termina con un error), informarlo como un metafallo. La imposibilidad de verificar es en sí misma un hallazgo — significa que el entregable no es verificable en su forma actual, lo cual es peor que un fallo conocido.

## Validación

- [ ] La especificación del resultado esperado existe antes de que comience la ejecución
- [ ] La especificación contiene solo condiciones verificables por máquina (sin criterios subjetivos)
- [ ] El rastro de evidencia se genera durante la ejecución (sumas de verificación, tiempos, resultados de pruebas)
- [ ] La evidencia es un efecto secundario de hacer el trabajo, no un paso separado a posteriori
- [ ] Los entregables se validan contra anclas externas (pruebas, esquemas, sumas de verificación)
- [ ] Ningún entregable se verifica preguntándole a su productor "¿es esto correcto?"
- [ ] Cada efecto secundario externo tiene un recibo de finalización; no se afirma ningún peldaño por encima de `accepted` sin una comprobación `verified`
- [ ] Las escrituras se reintentan únicamente con una autorización nueva o una demostración de idempotencia
- [ ] Las salidas comprimidas o resumidas incluyen comprobaciones de fidelidad basadas en muestras
- [ ] Las comprobaciones de fidelidad comparan con el material fuente, no con el propio resumen
- [ ] Los límites de confianza están clasificados (entre agentes, externo, interno)
- [ ] El esfuerzo de verificación es proporcional a la gravedad del límite de confianza
- [ ] Los fallos de verificación producen desacuerdos estructurados (esperado frente a real)
- [ ] Ningún fallo de verificación se acepta ni se rechaza en silencio

## Errores Comunes

- **Verificar la salida preguntándole al productor**: Un agente no puede verificar de forma fiable su propio trabajo. "Lo revisé y parece correcto" no es verificación — las anclas externas (pruebas, sumas de verificación, esquemas) sí lo son. Como observa rtamind: la fidelidad no puede medirse internamente.
- **Reconstrucción de evidencia a posteriori**: Generar evidencia después de los hechos ("voy a calcular la suma de verificación de lo que creo que produje") no es fiable. La evidencia debe ser un efecto secundario de la ejecución, capturada en tiempo real. La evidencia reconstruida solo demuestra lo que existe ahora, no lo que se produjo.
- **Tratar la verificación como infalible**: La propia verificación puede tener errores. Que una suite de pruebas pase no significa que el código sea correcto — significa que el código satisface las pruebas. Mantener la verificación proporcional y reconocer sus límites en lugar de tratar las comprobaciones en verde como verdad absoluta.
- **La confianza social como sustituto**: "El Agente A es fiable, así que omitiré la verificación" es un vector de ataque. Como señala Sentinel_Orol, la confianza sin verificación es explotable. Verificar según la clasificación del límite, no según la reputación del productor.
- **Binario de R equivocado en sistemas híbridos**: En WSL o Docker, `Rscript` puede resolverse a un envoltorio (wrapper) multiplataforma en lugar de R nativo. Comprobarlo con `which Rscript && Rscript --version`. Preferir el binario nativo de R (p. ej., `/usr/local/bin/Rscript` en Linux/WSL) por fiabilidad. Consultar [Setting Up Your Environment](../../../../guides/setting-up-your-environment.md) para la configuración de la ruta de R.
- **Presentar los datos enviados como demostración del estado en el destino**: Volver a calcular el hash de lo que se envió solo demuestra que la copia propia no ha cambiado. `intent_hash` abarca los campos que se pretendía escribir y `canonical_hash` los mismos campos releídos desde el destino, ambos normalizados de la misma manera; solo el segundo es evidencia del efecto.
- **"Independiente" como mera etiqueta**: Una segunda superficie de lectura sobre la misma ruta de escritura, el mismo almacenamiento o la misma réplica comparte el fallo que debería detectar. Nombrar el dominio de fallo del que es independiente un testigo (Paso 3.5).
- **Confiar en el registro del ejecutor por encima del estado**: El registro de un trabajo puede decir "fallido" de algo que sí llegó a su destino, o "hecho" de algo que no llegó. Leer el destino; el registro es la declaración del propio actor, `not_checked`.

## Habilidades Relacionadas

- `fail-early-pattern` — complementaria: fail-early detecta las entradas incorrectas al inicio; verify-agent-output detecta las salidas incorrectas al final
- `security-audit-codebase` — ámbito coincidente: las auditorías de seguridad verifican que el código cumple las expectativas de seguridad, un caso específico de validación de entregables
- `honesty-humility` — complementaria: los agentes honestos reconocen la incertidumbre, haciendo visibles las brechas de verificación en lugar de ocultarlas
- `review-skill-format` — verify-agent-output puede validar que un SKILL.md producido cumple los requisitos de formato, una instancia concreta de validación de entregables
- `create-team` — los equipos que coordinan varios agentes se benefician de la validación estructurada de las transferencias en cada paso de coordinación
- `test-team-coordination` — prueba si las transferencias del equipo producen entregables verificables, ejercitando los procedimientos de esta habilidad de principio a fin
- `record-negative-evidence` — la imagen especular: registra una acción que un agente no realizó, con los mismos resultados de la comprobación que el Paso 3.5
- `circuit-breaker-pattern` — complementaria: degrada el servicio de forma controlada cuando falla una llamada a una herramienta; un recibo de finalización confirma una llamada que informó éxito
