# Parejas de la charca: un juego de memoria con JavaFX

Un juego de memoria en una ventana de JavaFX: dieciséis cartas boca abajo, y las volteas de dos en dos para encontrar las parejas. Tú escribes las reglas del juego en clases Java normales que JUnit 5 prueba sin ventana, luego las conectas a la ventana, y Maven ejecuta ambas cosas en tu propio ordenador.

## Qué vas a construir

Una ventana con un tablero de 16 cartas, de 4 por 4, todas mostrando `?`. Cada carta esconde uno de ocho animales de la charca, y cada animal está en exactamente dos cartas. Haz clic en una carta y muestra su animal. Haz clic en una segunda:

- Si ambas muestran el mismo animal, encontraste una pareja. Quedan boca arriba y sus botones se vuelven grises.
- Si no, ambas quedan boca arriba para que puedas memorizarlas. Tu siguiente clic las vuelve a poner boca abajo, y luego voltea la carta que pulsaste.

Cada segunda carta que volteas es una jugada. La línea bajo el tablero lleva la puntuación, y **New game** vuelve a barajar las cartas:

```text
Moves: 5, pairs: 2 of 8
...
You found all 8 pairs in 14 moves.
```

Las reglas del juego no necesitan ventana, así que viven en clases propias, y las pruebas comprueban esas clases. La ventana solo muestra lo que dicen las reglas y le pasa tus clics:

| Archivo | Qué hace | Quién lo escribe |
| --- | --- | --- |
| [`Deck.java`](src/main/java/pairs/Deck.java) | Crea las cartas barajadas para una partida. | Tú (paso 1) |
| [`PairsGame.java`](src/main/java/pairs/PairsGame.java) | Las reglas: qué cartas están boca arriba, las parejas, las jugadas, ganar. | Tú (pasos 2 a 5) |
| [`StatusLine.java`](src/main/java/pairs/StatusLine.java) | El texto bajo el tablero. | Tú (paso 6) |
| [`PairsApp.java`](src/main/java/pairs/PairsApp.java) | La ventana de JavaFX. | Casi todo dado; tú la terminas (paso 7) |
| [`FlipResult.java`](src/main/java/pairs/FlipResult.java) | Un enum: qué hizo un volteo. | Ya dado |

Las pruebas están en [`src/test/java/pairs/`](src/test/java/pairs/), una clase de pruebas por cada uno de los pasos 1 a 6. Ninguna abre ventana, así que se ejecutan en cualquier sitio, también en los ordenadores de GitHub, que no tienen pantalla.

## Qué necesitas

- **Un JDK 21.** Por ejemplo [Eclipse Temurin 21](https://adoptium.net/temurin/releases/?version=21). Compruébalo en una terminal con `java -version`: debería decir `21`.
- **Maven 3.9** (3.6.3 o más reciente vale). Instálalo desde [maven.apache.org](https://maven.apache.org/download.cgi), o con el gestor de paquetes de tu sistema (`brew install maven` en macOS, `sudo apt install maven` en Ubuntu). Compruébalo con `mvn -version`: debería mostrar la versión de Maven y Java 21. Si muestra otro Java, pon en `JAVA_HOME` la carpeta de tu JDK 21.
- **No instalas JavaFX.** Maven lo descarga de Maven Central, en la versión de tu sistema (Windows, macOS o Linux).
- **Git**, si quieres subir el proyecto a GitHub desde la terminal (opcional). Consíguelo en [git-scm.com](https://git-scm.com/downloads), o con tu gestor de paquetes (`brew install git`, `sudo apt install git`).
- **Un editor.** Cualquiera sirve. IntelliJ IDEA, Eclipse, NetBeans y VS Code (con las extensiones de Java) abren un proyecto de Maven: abre la carpeta, o su `pom.xml`.
- **Lo que enseñó el curso**: ventanas, botones y layouts de JavaFX (módulos 48 a 50), números aleatorios con semilla (módulo 46), enums (módulo 39), `HashMap` (módulo 31), excepciones (módulo 42), pruebas unitarias (módulo 26) y Maven (módulo 54).

Unas 3 a 5 horas de trabajo.

### Maven en dos minutos

Maven construye un proyecto Java a partir de una descripción del mismo, [`pom.xml`](pom.xml). El pom dice qué versión de Java usar (21) y qué librerías necesita el proyecto: los controles de JavaFX para la ventana, y JUnit 5 para las pruebas. Maven las descarga de Maven Central la primera vez, así que tu primera ejecución necesita conexión a internet.

Maven espera los archivos en sitios fijos:

```text
javafx-game/
  pom.xml
  src/main/java/pairs/   the game and its window
  src/test/java/pairs/   the tests
```

Al construir, Maven escribe todo en una carpeta `target/`. Puedes borrar `target/` cuando quieras; Maven la vuelve a crear.

### El plugin de JavaFX

Desde Java 11, JavaFX no forma parte del JDK. Es una librería como cualquier otra, así que el pom la lista como dependencia (`org.openjfx:javafx-controls`). Un programa JavaFX necesita además algunos ajustes al arrancar, y el **javafx-maven-plugin** se encarga de ellos. El pom le dice al plugin qué clase arrancar:

```xml
<plugin>
    <groupId>org.openjfx</groupId>
    <artifactId>javafx-maven-plugin</artifactId>
    <version>0.0.8</version>
    <configuration>
        <mainClass>pairs.PairsApp</mainClass>
    </configuration>
</plugin>
```

Entonces `mvn javafx:run` compila el código y abre la ventana. Esa es la forma más fácil de arrancar el programa; el `java -cp target/classes pairs.PairsApp` a secas no funciona, porque no sabe dónde está JavaFX.

### JUnit 5 en dos minutos

Las pruebas del curso usaban JUnit 4. JUnit 5 se parece casi igual, con tres diferencias que verás en las pruebas de este proyecto:

- Los imports vienen de `org.junit.jupiter.api`: `import org.junit.jupiter.api.Test;` y `import static org.junit.jupiter.api.Assertions.assertEquals;`.
- Un mensaje para mostrar al fallar va al **final**: `assertEquals(1, game.moves(), "moves after one turn")`.
- `assertThrows` comprueba que un código lanza una excepción:

  ```java
  assertThrows(IllegalArgumentException.class, () -> new PairsGame(List.of("crab")));
  ```

## Pasos

Cada paso dice qué `// TODO` rellenar y qué clase de pruebas los comprueba. Hazlos en orden: las partes de adelante usan las de atrás. Tras cada paso, ejecuta las pruebas de ese paso (mira "Ejecutar las pruebas" más abajo) y sigue cuando pasen.

La mayoría de las pruebas construyen un juego pequeño con las cartas en un orden conocido en lugar de un mazo barajado, como `new PairsGame(List.of("crab", "snail", "crab", "snail"))`. Así saben dónde está cada carta. Las posiciones cuentan desde 0, como los índices de una lista.

### Paso 0: dejar el proyecto funcionando

Descomprime el proyecto, abre una terminal en su carpeta (la que tiene `pom.xml`) y ejecuta `mvn test`. Maven descarga lo que necesita, compila el código y ejecuta las pruebas. Casi todas fallan, la mayoría con `UnsupportedOperationException`: es lo esperado, ya que los métodos aún no están escritos. Si en su lugar ves un error de compilación o "command not found", comprueba tu JDK y tu Maven con `java -version` y `mvn -version`.

`mvn javafx:run` todavía no abre la ventana. Se detiene con `UnsupportedOperationException: Deck.pairs isn't written yet (step 1)`, porque la ventana necesita el mazo y el juego. Tras el paso 2 abre con 16 botones `?` que aún no hacen nada.

### Paso 1: barajar las cartas

Escribe `Deck.pairs(List<String> symbols, Random random)` en [`Deck.java`](src/main/java/pairs/Deck.java). Devuelve una lista nueva con cada símbolo dos veces, en un orden barajado.

- Baraja con el `Random` que te dan, no con uno nuevo: lo hace `Collections.shuffle(list, random)`. Así la misma semilla da siempre el mismo orden, que es lo que permite a una prueba comprobar un mazo barajado. La ventana pasa `new Random()`, así que cada partida es distinta.
- No cambies la lista de símbolos que te dan.
- Lanza una `IllegalArgumentException` si `symbols` está vacía, o si un mismo símbolo aparece más de una vez (eso haría cuatro cartas de él).

`Deck.TIDE_POOL` viene dado: los ocho animales del juego en la ventana.

Lo comprueba `DeckTest`.

### Paso 2: una partida nueva

Rellena los campos y el constructor de [`PairsGame.java`](src/main/java/pairs/PairsGame.java), y los métodos `size`, `symbolAt`, `isFaceUp`, `isMatched`, `pairCount`, `pairsFound` y `moves`.

- `new PairsGame(cards)` recibe las cartas en su orden en el tablero: `cards.get(0)` es el símbolo de la posición 0. Guarda tu propia copia de la lista (`new ArrayList<>(cards)`), para que cambios posteriores en la lista de quien llama no cambien la partida, y no cambies la lista de quien llama.
- Lanza una `IllegalArgumentException` si `cards` está vacía, o si algún símbolo no está en exactamente dos cartas. Un `HashMap<String, Integer>` que cuente cada símbolo es una forma de comprobarlo.
- En una partida nueva toda carta está boca abajo y nada está emparejado. `pairCount()` es la mitad del número de cartas; `pairsFound()` y `moves()` empiezan en 0.
- `symbolAt(position)` da el símbolo de la carta, esté o no boca arriba (la ventana decide qué mostrar). Para una posición fuera del tablero, lanza una `IndexOutOfBoundsException`. El `get` de una lista ya te lo hace.

Qué cartas están boca arriba y cuáles emparejadas pueden ser dos arrays de `boolean`, o dos listas, u otra cosa: tú eliges.

Lo comprueba `NewGameTest`.

### Paso 3: voltear una carta, encontrar una pareja

Ahora el método principal, `flip(int position)`. Pone una carta boca arriba y devuelve un [`FlipResult`](src/main/java/pairs/FlipResult.java) que dice qué pasó. Un turno son dos volteos. Este paso cubre los turnos que encuentran pareja:

- La primera carta de un turno se pone boca arriba, y `flip` devuelve `FIRST_CARD`. Recuerda cuál fue: el siguiente volteo la necesita.
- La segunda también se pone boca arriba. Eso completa un turno, así que `moves()` sube 1. Si las dos cartas tienen el mismo símbolo (compara con `equals`), ambas quedan emparejadas, `pairsFound()` sube 1, y `flip` devuelve `MATCH`. El siguiente volteo empieza un turno nuevo.
- Una carta que ya está boca arriba no se puede voltear: es la primera del turno, o una carta emparejada. `flip` entonces no cambia nada y devuelve `IGNORED`. No cuenta como jugada, y un turno que iba en marcha sigue en marcha.
- Una posición fuera del tablero lanza una `IndexOutOfBoundsException`.

Lo comprueba `FlipTest`.

### Paso 4: sin pareja

Cuando la segunda carta de un turno no empareja con la primera, `flip` devuelve `NO_MATCH`. Cuenta como jugada, pero sin pareja. Ambas cartas quedan boca arriba por ahora, para que quien juega las vea (eso es lo que la ventana muestra hasta el siguiente clic).

Entonces la llamada **siguiente** a `flip`, antes que nada, vuelve a poner esas dos cartas boca abajo. Después sigue como en el paso 3 con la carta que le llegó. Así que:

- Voltear una tercera carta esconde las dos y hace de la tercera la primera de un turno nuevo: `FIRST_CARD`.
- Voltear una de las dos cartas mostradas esconde ambas, luego vuelve a voltear esa carta como primera de un turno nuevo: `FIRST_CARD`, y queda boca arriba.
- Voltear una carta emparejada también esconde las dos, y devuelve `IGNORED`.

Las cartas emparejadas nunca se vuelven a poner boca abajo.

Lo comprueba `MismatchTest`.

### Paso 5: ganar el juego

Escribe `isWon()`: el juego está ganado cuando se han encontrado todas las parejas. Luego añade una regla más a `flip`: una vez ganado el juego, todo volteo devuelve `IGNORED` y no cambia nada.

Lo comprueba `EndOfGameTest`. También juega una partida completa con un mazo barajado del paso 1.

### Paso 6: la línea de estado

Escribe `StatusLine.of(PairsGame game)` en [`StatusLine.java`](src/main/java/pairs/StatusLine.java). Devuelve el texto que la ventana muestra bajo el tablero:

- Mientras la partida sigue: `Moves: 3, pairs: 2 of 8` (las jugadas, las parejas encontradas, y cuántas parejas tiene el juego).
- Cuando está ganada: `You found all 8 pairs in 14 moves.`
- Con una sola jugada, di `1 move`, no `1 moves`. Y un juego de una sola pareja dice `You found the pair in 1 move.`

Lo comprueba `StatusLineTest`. Con esto, pasan todas las pruebas.

### Paso 7: la ventana

Las pruebas no abren ventanas, así que este último paso lo compruebas tú, con tus propios ojos. Abre [`PairsApp.java`](src/main/java/pairs/PairsApp.java). Es como las ventanas de los módulos 48 a 50: `start` construye un `GridPane` con un botón por carta, un `Label` para la línea de estado y un botón **New game**. Quedan dos `// TODO`:

1. En el gestor de eventos del botón de carta: voltea la carta de `position` con `game.flip(position)`, y luego llama a `refresh()`. (El gestor no necesita mirar el `FlipResult`; `refresh` muestra el juego tal como está ahora.)
2. En `refresh()`: recorre los botones de las cartas. Pon el texto de cada botón al símbolo de su carta cuando la carta está boca arriba, y a `FACE_DOWN` cuando no. Desactiva el botón cuando la carta está emparejada, con `button.setDisable(...)`, para que una pareja encontrada se vuelva gris. Luego pon el texto de la etiqueta de estado a `StatusLine.of(game)`.

Fíjate en que la ventana no tiene reglas propias: le pregunta al juego qué mostrar. Por eso las pruebas pudieron comprobar todo el juego sin ella.

Ejecútalo con `mvn javafx:run` y juega unas rondas. Cuando funcione, ideas para ir más lejos: un tablero más grande (más símbolos y `COLUMNS`), la mejor puntuación de la sesión en la línea de estado, o una pausa breve antes de que un fallo se ponga boca abajo (el `PauseTransition` de JavaFX). Escribe primero una prueba para cualquier cosa que cambie las reglas.

## Ejecutar las pruebas

En la carpeta del proyecto:

```shell
mvn test
```

Al principio fallan la mayoría: así sabes qué queda por hacer. Maven lista cada prueba fallida con lo que esperaba y lo que obtuvo, por ejemplo:

```text
[ERROR]   FlipTest.aMatchCountsAMoveAndAPair:60 moves after one turn ==> expected: <1> but was: <0>
```

Eso es la clase de pruebas, el nombre de la prueba (dice lo que se espera), la línea de la prueba, el mensaje y los valores. Abre la prueba para ver qué hace. Al final, `BUILD SUCCESS` significa que todas pasaron.

Para ejecutar solo las pruebas de un paso, nombra la clase de pruebas:

```shell
mvn test -Dtest=DeckTest
```

Tu editor también puede ejecutar las pruebas, de una en una si quieres: busca el botón de ejecutar junto a una prueba.

## Ejecutar el programa

```shell
mvn javafx:run
```

Maven compila el código y abre la ventana del juego. Cierra la ventana para terminar el programa. La primera ejecución descarga el plugin, así que necesita conexión.

En un editor, ejecútalo de la misma forma: la mayoría de editores listan los goals de Maven en un panel de Maven, donde `javafx:run` está bajo Plugins, javafx. Ejecutar `PairsApp` con el botón de ejecutar del editor puede fallar con "JavaFX runtime components are missing", porque eso no pasa por el plugin.

## Subirlo a GitHub (opcional)

El proyecto trae un workflow de GitHub Actions, [`.github/workflows/test.yml`](.github/workflows/test.yml). En tu propio repositorio de GitHub, ejecuta `mvn test` en los ordenadores de GitHub cada vez que haces push, y muestra el resultado en la pestaña **Actions** del repositorio. Esos ordenadores no tienen pantalla, y no la necesitan: las pruebas no abren la ventana. Nadie más ve los resultados salvo que tu repositorio sea público, y Java Arena no los ve en absoluto.

1. En [github.com](https://github.com), crea un repositorio nuevo (el **+** de arriba, luego **New repository**). Dale un nombre, como `tide-pool-pairs`. Déjalo vacío: sin README, sin .gitignore.
2. Pon los archivos del proyecto en la raíz del repositorio, de modo que `pom.xml` y la carpeta `.github` queden arriba del todo. Sin la carpeta `.github`, no se ejecuta nada.
   - **Con git** (en la carpeta del proyecto):

     ```shell
     git init
     git add .
     git commit -m "Tide pool pairs"
     git branch -M main
     git remote add origin https://github.com/YOUR-NAME/tide-pool-pairs.git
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

La app móvil de GitHub muestra la pestaña Actions y el resultado de cada ejecución, así que puedes seguir tus pruebas desde el móvil. Escribir el código, ejecutar Maven, jugar la partida y la primera subida necesitan el ordenador.