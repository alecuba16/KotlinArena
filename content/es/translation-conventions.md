# Convenciones de traducción (es) — KotlinArena

Fuente de verdad para todo el contenido en español de `content/es/`. Si un término no aparece aquí, tradúcelo como lo haría un profesor de programación en España, y luego añádelo aquí.

## Registro

- Trato de **tú**. Tono de profesor cercano y animoso, el del original: "Prueba a...", "Fíjate en que...", "Aún no te preocupes por...".
- Frases cortas. Lenguaje llano. Si el original tiene dos frases, escribe dos frases.
- Cero sensación de traducción automática. Nada de calcos: no "dar un vistazo", no "correr el programa", no "printear", no "bytecode" cuando basta "el código que ejecuta la JVM".
- No traduzcas de palabra a palabra: traduce la intención. Si el original dice "handy", escribe "útil", no "manuable".

## Código siempre en inglés

Dentro de backticks y de bloques de código, NADA se traduce:

- Palabras clave: `fun`, `val`, `var`, `println`, `when`, `is`, `in`, `override`, `private`...
- Tipos y clases: `String`, `Int`, `List`, `Boolean`, `Scanner`...
- Nombres de métodos y variables: `size`, `split`, `readln()`, `toUpperCase()`...
- Texto de error exacto mostrado al alumno (stacktraces, mensajes del compilador).
- stdout esperado en los tests (`Hello`, `at3`...).
- Nombres de archivos (`Main.kt`), rutas y URLs.

En prosa, cuando el nombre ES el concepto, se refiere al identificador real en backticks o se traduce el concepto con su glossario.

## Glosario

| Inglés | Español | Notas |
|---|---|---|
| compiler | compilador | |
| runtime | entorno de ejecución | "runtime" también vale en prosa técnica; los módulos 01-02 usan "entorno de ejecución" en la primera mención, mantenlo así para la primera aparición y usa runtime después si la frase lo pide |
| function | función | en Kotlin se prefiere función sobre método para `fun` |
| method | método | método de una clase/objeto |
| class | clase | |
| object | objeto | `object` de Kotlin en backticks si es la palabra clave |
| variable | variable | |
| loop | bucle | |
| string | cadena | "la cadena `\"hi\"`"; el tipo es `String` en backticks |
| integer / whole number | entero | número entero si hace falta |
| boolean | booleano | el tipo es `Boolean` |
| to print | imprimir | |
| output | salida | |
| blank | hueco | el hueco de relleno de un ejercicio; marker `[[blank]]` intocado |
| hint | pista | |
| task | tarea | |
| step | paso | un módulo tiene pasos |
| module | módulo | |
| challenge | desafío | |
| drill | práctica | "práctica" a secas (drills del Deathmatch); "drill" solo en backticks si es nombre propio |
| run | ejecutar | el programa se ejecuta |
| to run (a program) | ejecutar (un programa) | |
| check | comprobar | |
| solution | solución | |
| test | prueba | prueba unitaria para unit test |
| input | entrada | lo que escribe el usuario |
| statement | sentencia | sentencia if, sentencia when |
| expression | expresión | |
| argument | argumento | |
| parameter | parámetro | |
| return (verb) | devolver | |
| return value | valor de retorno | |
| exception | excepción | |
| file | archivo | |
| folder | carpeta | |
| keyword | palabra clave | |
| identifier | identificador | |
| literal | literal | |
| operator | operador | |
| inheritance | herencia | |
| interface | interfaz | |
| null | `null` | en backticks |
| list | lista | |
| map | mapa | |
| set | conjunto | |
| array | array | se mantiene; el tipo es `Array`, `IntArray`... |
| index | índice | |
| to iterate | recorrer | "iterar" también vale; recorrer es más natural en prosa |
| blueprint | plano | "el plano de los objetos" |
| call (a function) | llamar (a una función) | la llamada / call en backticks |
| call stack | pila de llamadas | |
| overflow | desbordamiento | |
| queue | cola | |
| stack (estructura) | pila | |
| tree | árbol | |
| node | nodo | |
| branch | rama | rama de un when/if |
| condition | condición | |
| constructor | constructor | |
| property | propiedad | |
| member | miembro | |
| subclass / superclass | subclase / superclase | |
| override | sobrescribir | `override` en backticks si es la palabra clave |
| overload | sobrecargar | |
| generic / type parameter | genérico / parámetro de tipo | |
| lambda | lambda | en backticks si es sintaxis |
| stream | stream | se mantiene (flujos de colecciones) |
| regular expression | expresión regular | |
| enum | enum | `enum class` en backticks; "enumerado" también vale |
| pattern matching | pattern matching | se mantiene; "coincidencia de patrones" solo la primera vez si conviene aclarar |
| sealed (class/interface) | sellada | clase sellada, jerarquía cerrada; `sealed` en backticks |
| record | record | se mantiene (Java records); clase de datos -> data class en backticks |
| debugger | depurador | |
| bug | bug | se mantiene; "error" para error genérico |
| crash | fallar / petar | "el programa falla con..."; coloquial "petar" solo si el tono lo pide |
| to throw | lanzar | lanza una excepción |
| to catch | capturar | la captura con `catch` |
| to cast | hacer cast | `as` en backticks; ClassCastException sin traducir |
| unit test | prueba unitaria | |
| GUI | GUI | se mantiene; interfaz gráfica la primera vez |
| UI | interfaz | la interfaz de usuario |
| layout | layout | se mantiene (layouts de GUI); "disposición" suena a calco |
| package | paquete | |
| import | import | `import` en backticks; el concepto es "importar" |
| annotation | anotación | |
| equality | igualdad | |
| reference | referencia | |
| value | valor | |
| copy | copia | |
| seed (Random) | semilla | |
| drawing | dibujo | |
| chart | gráfico | |
| pixel | píxel | |
| frame | frame / fotograma | frame para AnimationTimer, ventana si es Stage |
| view | vista | |

Decisiones discutidas y resueltas:

- **runtime -> entorno de ejecución / runtime**: los módulos 01-02 ya escritos usan "entorno de ejecución" en la primera mención. Acepta ambos; primera mención "entorno de ejecución", después "runtime" si suena mejor.
- **string -> cadena**, no "string": la palabra española existe y es la habitual en docencia ("la cadena `\"hi\"`"). El tipo `String` siempre en backticks, así no hay ambigüedad.
- **step -> paso**: cada módulo del curso se divide en pasos. "lección" se reserva para el contenido de un paso completo en textos de UI si algún día aparece.
- **challenge -> desafío**: "reto" también es correcto, pero desafío es más estándar en docencia.
- **drill -> práctica**: los drills son ejercicios de práctica tipo Deathmatch. Como nombre propio de la sección se mantiene "Deathmatch".
- **statement -> sentencia**: sentencia if, sentencia when. "instrucción" se reserva para hablar de instrucciones de máquina o pasos de un algoritmo.
- **array se mantiene**: no hay palabra española de uso real ("arreglo" es LATAM, "matriz" es otra cosa).
- **runtime se mantiene**: es el uso mayoritario de los desarrolladores hispanohablantes.

## Formato

- Estructura Markdown idéntica: mismos encabezados, misma negrita, mismas listas, mismas listas con viñetas SIN reordenar, mismo número de párrafos.
- Bloques de código y bloques de salida (``` output) intactos, sin traducir.
- Los marcadores `[[blank]]` quedan EXACTAMENTE igual, sin espacios dentro.
- Escapes (`\"`, `\\`) se conservan tal cual.
- Backticks: mismo texto dentro, misma posición alrededor.

## Comillas

Comillas dobles "..." (las del original). No se usan las angulares «...»: la interfaz ya muestra texto entre comillas dobles y mezclar estilos daría un aspecto inconsistente. Un texto entre comillas en el original va entre comillas dobles en español.

## Números y fechas

- Convenciones es-ES: coma decimal (3,5), punto o espacio para miles solo si el original los trae, "1 de marzo de 2026".
- Decimales en código y salida de programas NUNCA se convierten: `3.5` sigue siendo `3.5`. Un valor que aparece en el código (como `slider.value = 5.8`) se escribe con punto también en la prosa que lo cita ("recorta el 5.8 a 5"); solo un resultado de cálculo contado en prosa lleva coma (3,5).
- Números en prosa: los mismos dígitos del original.

## Reglas de la revisión (ronda 1)

- Género de los tipos con nombre inglés: siempre masculino ("un String", "un Set", "un Int", "un Double"), también con "la variable String code" cuando el nombre es parte del identificador. Excepción: nombres de clases de excepción en `-ción` ("una `ArithmeticException`"), que van en femenino de forma natural.
- UI -> "la UI": cuando en la misma frase conviven una UI (de usuario) y una interface de Kotlin, NO traducir UI por interfaz; se desambigua con "la clase de UI" o "la UI".
- "los checks" -> "las comprobaciones" en prosa; el botón **Check** de la interfaz queda en inglés.
- "mientras corre" -> "mientras se ejecuta" (correr para programas, vetado).
- "kind of" -> "un tipo de" (nunca "una clase de su superclase").
- "in place" -> "ahí mismo" / "en el propio código"; "sort" como sustantivo -> "ordenación", o `sort` en backticks si es la llamada.
- "frame": tres sentidos en EN: estructura de un programa -> "esqueleto"; frame de AnimationTimer -> "frame"; frame de Stage -> "ventana".
- smart cast, pattern matching, checked/unchecked exception: se mantienen en inglés (nunca "excepciones marcadas").
- Identificadores usados como concepto: backticks ("la función `main`", "`readln`") o traducir el concepto ("la función principal"); nunca "el readln" descalzo.
- "spelling (de código)" -> "la forma de escribirlo" ("grafía" aceptable si ya está usado así).
- Proceso: antes de dar por buena una tanda, validar el shape del overlay contra `build-content-es.mjs` (la key de nivel superior que el script espera), porque un overlay con la key mal se ignora entero sin ningún error de build.

## Tono por archivo

- `course.es.yaml`: títulos de módulo como los llamaría un curso en España, breves ("Imprimir", "Leer entrada y cadenas").
- `topics.es.yaml`: una sola línea por término, mismo registro que el original (explicativo, seco, con ejemplos en backticks). El `term` queda en inglés.
- `placement.es.yaml`: las explicaciones (why) son de profesor: se puede usar "el truco está en...", pero sin florituras que el original no tiene.

## Decisiones de las tandas 03-59 (ronda 2)

- crash (prosa) -> "un fallo"; "petar" coloquial permitido una vez por módulo donde el EN es informal.
- caller -> "quien llama" / "la llamada"; call stack -> "pila de llamadas"; frame (runtime) -> "frame".
- local variable -> "variable local"; return type -> "tipo de retorno"; average -> "media".
- tracing (ejercicios de seguimiento a mano) -> "seguir el rastro"; round (de un bucle) -> "ronda".
- ticket (viaje) -> "billete"; price brackets -> "tramos"; fitness tracker -> "pulsómetro".
- "Kotlin programmers" -> "quienes programan en Kotlin" (inclusivo).
- carnet de estudiante -> "carné"; amount (dinero) -> "importe"; counter (mostrador) -> "mostrador".
- override -> "sobrescribir"; node/list/stack/queue -> nodo/lista/pila/cola; head -> cabeza; top (de la pila) -> cima; root/leaf -> raíz/hoja.
- scavenger hunt -> "gimcana"; bucket -> "cubo" (ronda 2: unificado con módulo 45 y las prácticas; primera mención del 32 con el inglés entre paréntesis, "**cubos** (en inglés, buckets)").
- milestone -> "hito"; lexer -> "el léxico (lexer)" la primera vez, luego "lexer"; token -> "token".
- wrapping (Life) -> "envolver / la envoltura"; blinker/glider (nombres de patrones) en inglés.
- due day -> "día de vencimiento"; late -> "atrasado"; loan desk -> "mostrador de préstamos"; refusal -> "negativa".
- room/exit/item/goal -> habitación/salida/cosa/objetivo (los formatos de línea `room;...` intactos).
- jellyfish -> "medusa"; bubble -> "burbuja"; heading -> "rumbo"; seed -> "semilla"; game loop -> "bucle de juego"; nose -> "morro"; pop -> "reventar"; bump -> "choque".
- elevator floor -> "planta"; dry spell -> "racha seca"; cents -> "céntimos"; empty piece -> "trozo vacío" / "cadena vacía" según contexto.
- blueprint -> "plano"; signature/header -> "cabecera"; encapsulation -> "encapsulación"; instance variables -> "variables de instancia"; bookkeeping -> "contabilidad".
- tidy (claves) -> "normalizar"; lookup -> "consulta"; put (mapa) -> "meter/asignar" con `put` en backticks; fallback -> "valor por defecto" en títulos, "fallback" en prosa cuando es la expresión.
- ascent -> "encadenado" (jerga de escalada); regular (socio) -> "socio habitual"; route -> "vía"; grade -> "grado"; test drive -> "programa de prueba".
- bucket (hash) en prosa: "cubo"; el código y los outputs (`buckets`, `bucketFor`, "goes to bucket") siguen en inglés.
- Ronda 2: hash code -> "código hash" en prosa (unificado; `hashCode` y outputs en inglés); "cast inteligente" -> "smart cast" (ya estaba vetado traducirlo, aplicado en 36); "correr" para ejecución vetado también en infinitivo ("se puede ejecutar").
