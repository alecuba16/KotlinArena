# Estadísticas de palabras en la línea de comandos

Un pequeño programa de línea de comandos que lee archivos de texto y te dice cuántas líneas, palabras y caracteres tienen, y qué palabras aparecen más a menudo. Lo construyes con Maven y lo compruebas con pruebas de JUnit 5, en tu propio ordenador.

## Qué vas a construir

Un programa llamado `word-stats`. Le das los nombres de uno o más archivos de texto, y él imprime un informe breve por cada archivo. Con dos o más archivos, imprime también el total.

```text
$ java -cp target/classes wordstats.WordStats --top 3 samples/harbor.txt samples/lighthouse.txt
samples/harbor.txt
  lines: 7
  words: 72
  characters: 373
  different words: 52
  most frequent:
        12  the
         3  and
         3  boats

samples/lighthouse.txt
  lines: 7
  words: 62
  characters: 322
  different words: 45
  most frequent:
        10  the
         2  a
         2  and

total
  lines: 14
  words: 134
  characters: 695
  different words: 88
  most frequent:
        22  the
         5  and
         4  a
```

Entiende estas opciones, antes, entre o después de los nombres de archivo:

| Opción | Qué hace |
| --- | --- |
| `--top N` | Muestra las N palabras más frecuentes (10 si lo dejas fuera). |
| `--min-length N` | Deja fuera de la lista de más frecuentes las palabras de menos de N caracteres (1 si lo dejas fuera). Prueba `--min-length 4` para saltarte "the" y "and". |
| `--case-sensitive` | Cuenta "Tide" y "tide" como palabras distintas. Sin ella, las mayúsculas no importan. |
| `-h`, `--help` | Muestra un texto de ayuda breve. |

Cuando algo va mal, lo dice: una opción incorrecta imprime un mensaje y el texto de ayuda, y un archivo que no se puede leer se informa mientras los demás archivos se siguen contando.

El proyecto está partido en clases pequeñas, para que cada parte se pueda probar por separado:

| Archivo | Qué hace | Quién lo escribe |
| --- | --- | --- |
| [`Words.java`](src/main/java/wordstats/Words.java) | Parte una línea en palabras. | Tú (paso 1) |
| [`TextStats.java`](src/main/java/wordstats/TextStats.java) | Cuenta líneas, caracteres y palabras, con un `HashMap`. | Tú (pasos 2 y 3) |
| [`TextFiles.java`](src/main/java/wordstats/TextFiles.java) | Lee un archivo hacia un `TextStats`. | Tú (paso 4) |
| [`CommandLine.java`](src/main/java/wordstats/CommandLine.java) | Convierte los argumentos de la línea de comandos en `Options`. | Tú (paso 5) |
| [`WordStats.java`](src/main/java/wordstats/WordStats.java) | El programa: junta las piezas. | Tú (paso 6) |
| [`WordCount.java`](src/main/java/wordstats/WordCount.java), [`Options.java`](src/main/java/wordstats/Options.java) | Dos records que transportan datos entre las partes. | Ya dado |
| [`Report.java`](src/main/java/wordstats/Report.java) | Convierte las estadísticas en el texto de arriba, y tiene el texto de ayuda. | Ya dado |

Las pruebas están en [`src/test/java/wordstats/`](src/test/java/wordstats/), una clase de pruebas por cada paso.

## Qué necesitas

- **Un JDK 21.** Por ejemplo [Eclipse Temurin 21](https://adoptium.net/temurin/releases/?version=21). Compruébalo en una terminal con `java -version`: debería decir `21`.
- **Maven 3.9** (3.6.3 o más reciente vale). Instálalo desde [maven.apache.org](https://maven.apache.org/download.cgi), o con el gestor de paquetes de tu sistema (`brew install maven` en macOS, `sudo apt install maven` en Ubuntu). Compruébalo con `mvn -version`: debería mostrar la versión de Maven y Java 21. Si muestra otro Java, pon en `JAVA_HOME` la carpeta de tu JDK 21.
- **Git**, si quieres subir el proyecto a GitHub desde la terminal (opcional). Consíguelo en [git-scm.com](https://git-scm.com/downloads), o con tu gestor de paquetes (`brew install git`, `sudo apt install git`).
- **Un editor.** Cualquiera sirve. IntelliJ IDEA, Eclipse, NetBeans y VS Code (con las extensiones de Java) abren un proyecto de Maven: abre la carpeta, o su `pom.xml`. IntelliJ IDEA, Eclipse y NetBeans traen Maven integrado, así que puedes ejecutar las pruebas desde el editor si no instalas Maven tú mismo. VS Code necesita Maven instalado para ejecutar sus comandos.
- **Lo que enseñó el curso**: leer archivos línea a línea (módulo 20), `HashMap` (módulo 31), ordenar con un comparator (módulo 38), excepciones (módulo 42) y pruebas unitarias (módulo 26). El proyecto usa `java.nio.file` para los archivos, como hizo el curso con `Paths.get`.

Unas 3 a 5 horas de trabajo.

### Maven en dos minutos

Maven construye un proyecto Java a partir de una descripción del mismo, [`pom.xml`](pom.xml). El pom dice qué versión de Java usar (21) y qué librerías necesita el proyecto: aquí solo JUnit 5, para las pruebas. Maven las descarga de Maven Central la primera vez, así que tu primera ejecución necesita conexión a internet.

Maven espera los archivos en sitios fijos:

```text
word-stats/
  pom.xml
  src/main/java/wordstats/   the program
  src/test/java/wordstats/   the tests
  samples/                   two short text files to try the program on
```

Al construir, Maven escribe todo en una carpeta `target/`. Puedes borrar `target/` cuando quieras; Maven la vuelve a crear.

### JUnit 5 en dos minutos

Las pruebas del curso usaban JUnit 4. JUnit 5 se parece casi igual, con tres diferencias que verás en las pruebas de este proyecto:

- Los imports vienen de `org.junit.jupiter.api`: `import org.junit.jupiter.api.Test;` y `import static org.junit.jupiter.api.Assertions.assertEquals;`.
- Un mensaje para mostrar al fallar va al **final**: `assertEquals(3, stats.lineCount(), "lineCount")`.
- `assertThrows` comprueba que un código lanza una excepción:

  ```java
  assertThrows(IllegalArgumentException.class, () -> CommandLine.parse(new String[0]));
  ```

Las pruebas del paso 4 usan también `@TempDir`: JUnit le da a la prueba una carpeta temporal vacía donde escribir archivos, y la borra después.

## Pasos

Cada paso dice qué `// TODO` rellenar y qué clase de pruebas los comprueba. Hazlos en orden: las partes de adelante usan las de atrás. Tras cada paso, ejecuta las pruebas de ese paso (mira "Ejecutar las pruebas" más abajo) y sigue cuando pasen.

### Paso 0: dejar el proyecto funcionando

Descomprime el proyecto, abre una terminal en su carpeta (la que tiene `pom.xml`) y ejecuta `mvn test`. Maven descarga lo que necesita, compila el código y ejecuta las pruebas. Casi todas fallan con `UnsupportedOperationException`: es lo esperado, ya que los métodos aún no están escritos. Si en su lugar ves un error de compilación o "command not found", comprueba tu JDK y tu Maven con `java -version` y `mvn -version`.

### Paso 1: separar una línea en palabras

Escribe `Words.split(String line)` en [`Words.java`](src/main/java/wordstats/Words.java). Devuelve las palabras de la línea, en orden, tal como están escritas.

- Una palabra es una racha de letras, dígitos y apóstrofos (`'`). `Character.isLetterOrDigit(c)` dice si un carácter es una letra o un dígito, y también conoce letras como `é`.
- Cualquier otro carácter termina la palabra: espacios, tabuladores, signos de puntuación, guiones, barras. Así, `well-known` son dos palabras.
- Los apóstrofos al principio o al final de una palabra no forman parte de ella: `'ahoy'` es la palabra `ahoy`, mientras que `don't` sigue siendo `don't`. Un apóstrofo solo no es ninguna palabra.
- Respeta las mayúsculas tal cual. Una línea vacía, o sin letras ni dígitos, da una lista vacía.

Una forma de hacerlo: recorre la línea con un `StringBuilder`, añadiéndole caracteres mientras pertenezcan a una palabra, y termina la palabra en cuanto llega otro carácter (y al final de la línea).

Lo comprueba `WordsTest`.

### Paso 2: contar líneas, caracteres y palabras

Rellena [`TextStats.java`](src/main/java/wordstats/TextStats.java): los campos, el constructor, `addLine`, `lineCount`, `characterCount`, `wordCount`, `distinctWordCount` y `countOf`.

- `addLine(line)` añade una línea: una línea más, la longitud de la línea en caracteres (espacios y puntuación incluidos; no hay saltos de línea dentro) y sus palabras de `Words.split`.
- Guarda un `HashMap<String, Integer>` de cada palabra a cuántas veces apareció. `distinctWordCount()` es cuántas palabras distintas hay, y `countOf(word)` cuántas veces apareció una palabra (0 si nunca).
- `new TextStats(false)` ignora las mayúsculas: cuenta cada palabra en minúsculas con `toLowerCase(Locale.ROOT)` (y `import java.util.Locale;`), así que "Tide", "tide" y "TIDE" son una sola palabra. `Locale.ROOT` da el mismo resultado en cualquier ordenador: el `toLowerCase()` a secas sigue el idioma del ordenador, y en turco convierte la `I` en una `ı` sin punto. Entonces `countOf` también ignora las mayúsculas: `countOf("Tide")` y `countOf("tide")` dan lo mismo. `new TextStats(true)` mantiene las palabras tal cual.

Lo comprueba `TextStatsTest`.

### Paso 3: las palabras más frecuentes, y sumar estadísticas

Todavía en `TextStats.java`:

- `mostFrequent(n, minLength)` devuelve una `List<WordCount>` de como mucho `n` palabras, las más frecuentes primero. Las palabras con el mismo recuento van en orden alfabético (el `compareTo` de `String`), así que el resultado es siempre el mismo. Las palabras de menos de `minLength` caracteres se quedan fuera antes de coger las primeras `n`. Si `n` es 0 o menos, la lista queda vacía. Con las mayúsculas ignoradas, las palabras de la lista van en minúsculas.
- `addAll(other)` suma los recuentos de otro `TextStats` a este: líneas, caracteres, palabras, y el recuento de cada palabra. No debe cambiar `other`. El programa lo usa para el total.

[`WordCount`](src/main/java/wordstats/WordCount.java) es un record, así que `new WordCount("boat", 3)` crea uno y `word()` y `count()` lo leen. Para ordenar, haz una lista de `WordCount` y dale a `sort` un comparator que compare primero los recuentos y, cuando empaten, las palabras.

Lo comprueba `MostFrequentTest`.

### Paso 4: leer un archivo

Escribe `TextFiles.read(Path file, boolean caseSensitive)` en [`TextFiles.java`](src/main/java/wordstats/TextFiles.java): crea un `TextStats` nuevo, añade cada línea del archivo y lo devuelve.

`Files.readAllLines(file)` (de `java.nio.file.Files`) da las líneas de un archivo UTF-8 como una `List<String>`, sin los saltos de línea, y también entiende los saltos de Windows (`\r\n`). Un `Scanner` sobre el archivo, como en el curso, también vale. Si el archivo no se puede leer, deja pasar la `IOException`: el método ya declara `throws IOException`, y el paso 6 se ocupa de ella.

Lo comprueba `TextFilesTest`.

### Paso 5: leer la línea de comandos

Cuando ejecutas `java wordstats.WordStats --top 3 notes.txt`, `main` recibe en su `String[] args` las palabras que van después del nombre de la clase: aquí `{"--top", "3", "notes.txt"}`. Escribe `CommandLine.parse(String[] args)` en [`CommandLine.java`](src/main/java/wordstats/CommandLine.java), que las convierte en un record [`Options`](src/main/java/wordstats/Options.java).

- `--top N` y `--min-length N` toman el argumento siguiente como su número. Debe ser un número entero de al menos 1.
- `--case-sensitive` activa `caseSensitive`, y `-h` o `--help` activa `help`.
- Cualquier otro argumento que empiece por `-` es una opción desconocida. Todo lo demás es un nombre de archivo, guardado en el orden dado.
- Las opciones pueden ir en cualquier sitio: antes, entre o después de los archivos. Sin ellas, `top` es `CommandLine.DEFAULT_TOP` y `minLength` es `CommandLine.DEFAULT_MIN_LENGTH`.

Cuando los argumentos están mal, lanza una `IllegalArgumentException` con un mensaje que ayude al usuario a arreglarlo. Las pruebas comprueban que el mensaje nombra la opción en cuestión:

- `--top` o `--min-length` al final, sin número después, o seguidos de algo que no sea un número entero de al menos 1 (`--top three`, `--top 0`). El mensaje nombra la opción, como en `--top needs a whole number, not three`. Cuidado: `Integer.parseInt` lanza una `NumberFormatException` cuyo mensaje no nombra la opción, así que captúrala y lanza la tuya.
- Una opción desconocida, como `--color`. El mensaje la nombra: `unknown option --color`.
- Ningún archivo, salvo que se haya dado `--help`.

Lo comprueba `CommandLineTest`.

### Paso 6: juntarlo todo

Escribe `WordStats.run(String[] args, PrintStream out, PrintStream err)` en [`WordStats.java`](src/main/java/wordstats/WordStats.java). `main` ya viene dado: llama a `run` con `System.out` y `System.err`. Imprime con `out.print(...)` y `err.println(...)` en lugar de con `System.out`, para que las pruebas puedan capturar lo que imprime `run`. `run` devuelve el estado de salida del programa.

1. Parsea los argumentos con `CommandLine.parse`. Si lanza una `IllegalArgumentException`, imprime su mensaje en `err` (seguido de `Report.usage()` si quieres) y devuelve 2.
2. Si `help` está activo, imprime `Report.usage()` en `out` y devuelve 0, sin leer ningún archivo.
3. Lee cada archivo con `TextFiles.read(Path.of(name), ...)` e imprime `Report.format(name, stats, top, minLength)` en `out` con `out.print`, usando el nombre del archivo tal como se dio. Pon una línea vacía entre dos informes. Con un solo archivo, no imprimas nada más en `out`.
4. Si un archivo no se puede leer (una `IOException`), imprime en `err` un mensaje que lo nombre, y sigue con el siguiente archivo.
5. Si se leyeron dos o más archivos, imprime el total después de ellos, tras una línea vacía: crea un `TextStats` con el mismo ajuste de `caseSensitive`, añádele las estadísticas de cada archivo con `addAll`, e imprímelo con el título `Report.TOTAL`. Cuenta los archivos que se leyeron, no los nombrados: si de dos archivos solo se pudo leer uno, no hay total.
6. Devuelve 1 si algún archivo no se pudo leer, y 0 en caso contrario.

Lo comprueba `WordStatsTest`. Cuando pasan todas las pruebas, el programa está listo: pruébalo con tus propios archivos.

Los archivos deben estar en UTF-8. Con `Files.readAllLines`, un archivo guardado en otra codificación (un archivo antiguo de Windows o Latin-1 con acentos) se informa como `can't read notes.txt (MalformedInputException)`. Con un `Scanner`, sus letras acentuadas salen mal directamente. Guarda el archivo como UTF-8 en tu editor y vuelve a probar.

## Ejecutar las pruebas

En la carpeta del proyecto:

```shell
mvn test
```

Al principio fallan la mayoría: así sabes qué queda por hacer. Maven lista cada prueba fallida con lo que esperaba y lo que obtuvo, por ejemplo:

```text
[ERROR]   TextStatsTest.ignoresCaseWhenNotCaseSensitive:77 countOf("Tide") ignores case too ==> expected: <4> but was: <0>
```

Eso es la clase de pruebas, el nombre de la prueba (dice lo que se espera), la línea de la prueba, el mensaje y los valores. Abre la prueba para ver qué hace. Al final, `BUILD SUCCESS` significa que todas pasaron.

Para ejecutar solo las pruebas de un paso, nombra la clase de pruebas:

```shell
mvn test -Dtest=WordsTest
```

Tu editor también puede ejecutar las pruebas, de una en una si quieres: busca el botón de ejecutar junto a una prueba.

## Ejecutar el programa

Compílalo y ejecútalo con `java`, dando las opciones y los archivos después del nombre de la clase:

```shell
mvn compile
java -cp target/classes wordstats.WordStats samples/harbor.txt
java -cp target/classes wordstats.WordStats --top 5 --min-length 4 samples/harbor.txt samples/lighthouse.txt
java -cp target/classes wordstats.WordStats --help
```

O deja que Maven lo ejecute, con los argumentos en `-Dexec.args` (el pom prepara el plugin exec para esto):

```shell
mvn compile exec:java "-Dexec.args=--top 5 samples/harbor.txt"
```

`-cp target/classes` le dice a Java dónde puso Maven las clases compiladas. En Windows, escribe las rutas con `\` o con `/`, ambas valen.

## Subirlo a GitHub (opcional)

El proyecto trae un workflow de GitHub Actions, [`.github/workflows/test.yml`](.github/workflows/test.yml). En tu propio repositorio de GitHub, ejecuta `mvn test` en los ordenadores de GitHub cada vez que haces push, y muestra el resultado en la pestaña **Actions** del repositorio. Nadie más lo ve salvo que tu repositorio sea público, y Java Arena no lo ve en absoluto.

1. En [github.com](https://github.com), crea un repositorio nuevo (el **+** de arriba, luego **New repository**). Dale un nombre, como `word-stats`. Déjalo vacío: sin README, sin .gitignore.
2. Pon los archivos del proyecto en la raíz del repositorio, de modo que `pom.xml` y la carpeta `.github` queden arriba del todo. Sin la carpeta `.github`, no se ejecuta nada.
   - **Con git** (en la carpeta del proyecto):

     ```shell
     git init
     git add .
     git commit -m "Word statistics project"
     git branch -M main
     git remote add origin https://github.com/YOUR-NAME/word-stats.git
     git push -u origin main
     ```

     El `.gitignore` mantiene `target/` fuera del repositorio.

     La primera vez que uses git en un ordenador, dile tu nombre y tu correo, o `git commit` se detiene con "Author identity unknown":

     ```shell
     git config --global user.name "Your Name"
     git config --global user.email you@example.com
     ```

     El primer `git push` te pide iniciar sesión, y GitHub no acepta ahí la contraseña de tu cuenta. Git para Windows abre una ventana del navegador para que inicies sesión. En macOS y Linux, inicia sesión antes con [GitHub CLI](https://cli.github.com) (`gh auth login`, y déjalo configurar git), o pega un [token de acceso personal](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens) cuando git pida la contraseña. [GitHub Desktop](https://desktop.github.com) también inicia sesión por ti.
   - **En el navegador**: en la página del repositorio nuevo, elige **uploading an existing file** y arrastra los archivos y carpetas del proyecto, luego **Commit changes**. No subas `target/`. Las carpetas cuyo nombre empieza por un punto están ocultas en macOS y Linux: pulsa `Cmd+Shift+.` en el Finder de macOS, o `Ctrl+H` en la mayoría de gestores de archivos de Linux, para ver `.github`.
3. Abre la pestaña **Actions**. Tras cada push empieza una ejecución llamada **Tests**. Una marca verde significa que pasaron todas las pruebas; una cruz roja significa que falló alguna, y el registro de la ejecución muestra cuáles, igual que `mvn test` en tu ordenador. Antes de terminar el proyecto, el rojo es lo esperado.

La app móvil de GitHub muestra la pestaña Actions y el resultado de cada ejecución, así que puedes seguir tus pruebas desde el móvil. Escribir el código, ejecutar Maven y la primera subida necesitan el ordenador.