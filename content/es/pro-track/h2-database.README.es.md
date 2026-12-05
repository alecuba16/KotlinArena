# Un alijo de lana con JDBC y H2

Un pequeño programa para tejedoras y tejedores que lleva la cuenta de su lana en una base de datos de verdad. Tú escribes el objeto de acceso a datos (DAO) que crea la tabla y añade, busca, cambia y borra filas con JDBC y H2, y pruebas de JUnit lo comprueban contra una base de datos nueva en memoria.

## Qué vas a construir

Un alijo de lana: cada línea dice cuántos madejas de un hilo te trajo de una tienda. El programa es una interfaz de usuario de texto sobre una base de datos en un archivo, `yarnstash.mv.db`, así que tu lana sigue ahí la próxima vez que lo arranques. Una sesión se ve así (lo que tú escribes va después de cada `:`):

```text
Yarn stash. Commands: add, list, search, change, remove, totals, quit
Command: add
Yarn: Gray alpaca
Shop: Knit Nook
Skeins: 2
Added yarn 1.
Command: add
Yarn: Cotton bloom
Shop: Knit Nook
Skeins: 6
Added yarn 2.
Command: add
Yarn: Gray alpaca
Shop: Market stall
Skeins: 1
Added yarn 3.
Command: search
Name contains: ALPACA
#1 Gray alpaca x2 from Knit Nook
#3 Gray alpaca x1 from Market stall
Command: totals
Cotton bloom: 6
Gray alpaca: 3
Command: remove
Id: 2
Removed yarn 2.
Command: quit
Bye!
```

La interfaz de usuario (`YarnStash.java`), `Main.java`, la clase `Yarn` y la interfaz `YarnDao` ya están listas. Tu parte es la clase que habla con la base de datos, `JdbcYarnDao.java`. La interfaz de usuario solo conoce la interfaz `YarnDao`, como en el paso sobre DAOs del módulo 54, así que el resto del programa no ve nada de SQL.

## Qué necesitas

- **Un JDK 21.** Por ejemplo [Eclipse Temurin 21](https://adoptium.net/temurin/releases/?version=21). Compruébalo en una terminal con `java -version`: debería decir `21`.
- **Maven 3.9** (3.6.3 o más reciente vale). Instálalo desde [maven.apache.org](https://maven.apache.org/download.cgi), o con el gestor de paquetes de tu sistema (`brew install maven` en macOS, `sudo apt install maven` en Ubuntu). Compruébalo con `mvn -version`: debería mostrar la versión de Maven y Java 21. Si muestra otro Java, pon en `JAVA_HOME` la carpeta de tu JDK 21. [La página del Pro Track](https://javaarena.com/pro/) tiene estos pasos de instalación con más detalle.
- **Ninguna base de datos que instalar.** H2 es una base de datos escrita en Java, y Maven la descarga de Maven Central como cualquier otra librería. Su dependencia ya está en `pom.xml`:

  ```xml
  <dependency>
      <groupId>com.h2database</groupId>
      <artifactId>h2</artifactId>
      <version>2.4.240</version>
  </dependency>
  ```

- **Git**, si quieres subir el proyecto a GitHub desde la terminal (opcional). Consíguelo en [git-scm.com](https://git-scm.com/downloads), o con tu gestor de paquetes (`brew install git`, `sudo apt install git`).
- **Un editor.** Cualquiera sirve. IntelliJ IDEA, Eclipse, NetBeans y VS Code (con las extensiones de Java) abren un proyecto de Maven: abre la carpeta, o su `pom.xml`. IntelliJ IDEA, Eclipse y NetBeans traen Maven integrado, así que puedes ejecutar las pruebas desde el editor si no instalas Maven tú mismo. VS Code necesita Maven instalado para ejecutar sus comandos.
- **Lo que enseñó el curso**, en particular:
  - [Librerías y herramientas](https://javaarena.com/learn/libraries-and-tools/) (módulo 54): Maven, los DAO, y el paso [Una base de datos real con JDBC](https://javaarena.com/learn/libraries-and-tools/databases/), que este proyecto pone en práctica. Lee otra vez ese paso antes de empezar.
  - [Excepciones](https://javaarena.com/learn/exceptions/) (módulo 42): lanzar, capturar, y try-with-resources.
  - [Interfaces](https://javaarena.com/learn/interfaces/) (módulo 35) y [mapas hash](https://javaarena.com/learn/hash-maps/) (módulo 31).
- Unas 3 a 5 horas.

Los archivos del proyecto:

| Archivo | Qué es |
| --- | --- |
| [`src/main/java/yarnstash/JdbcYarnDao.java`](src/main/java/yarnstash/JdbcYarnDao.java) | El DAO sobre la base de datos. **Este lo escribes tú**, en sus `// TODO`. |
| [`src/main/java/yarnstash/YarnDao.java`](src/main/java/yarnstash/YarnDao.java) | La interfaz: qué debe hacer cada método. Listo. |
| [`src/main/java/yarnstash/Yarn.java`](src/main/java/yarnstash/Yarn.java) | Una línea del alijo: id, nombre, tienda, madejas. Listo. |
| [`src/main/java/yarnstash/YarnStash.java`](src/main/java/yarnstash/YarnStash.java), [`Main.java`](src/main/java/yarnstash/Main.java) | La interfaz de usuario de texto, y el arranque del programa. Listos. |
| `src/test/java/yarnstash/` | Las pruebas, una clase por paso, y `TestDatabase`, su ayudante. |

### Maven en dos minutos

Maven construye un proyecto Java a partir de una descripción del mismo, [`pom.xml`](pom.xml). El pom dice qué versión de Java usar (21) y qué librerías necesita el proyecto: H2, la base de datos, para el programa, y JUnit 5 para las pruebas. Maven las descarga de Maven Central la primera vez, así que tu primera ejecución necesita conexión a internet.

Maven espera los archivos en sitios fijos:

```text
h2-database/
  pom.xml
  src/main/java/yarnstash/   the program
  src/test/java/yarnstash/   the tests
```

Al construir, Maven escribe todo en una carpeta `target/`. Puedes borrar `target/` cuando quieras; Maven la vuelve a crear.

### JUnit 5 en dos minutos

Las pruebas del curso usaban JUnit 4. JUnit 5 se parece casi igual, con tres diferencias que verás en las pruebas de este proyecto:

- Los imports vienen de `org.junit.jupiter.api`: `import org.junit.jupiter.api.Test;` y `import static org.junit.jupiter.api.Assertions.assertEquals;`.
- Un mensaje para mostrar al fallar va al **final**: `assertEquals(1, TestDatabase.rows(url), "add should insert one row")`.
- `assertThrows` comprueba que un código lanza una excepción:

  ```java
  assertThrows(IllegalArgumentException.class, () -> dao.add("", "Knit Nook", 1));
  ```

## Pasos

Cada método de `JdbcYarnDao` sigue el mismo patrón que el `JdbcRepairJobDao` del módulo 54: abre una conexión con `connect()` (ya está listo), prepara una sentencia SQL con un `?` por cada valor, rellena los valores con `setString` y `setInt` (numerados desde 1), la ejecuta y lee la respuesta. El try-with-resources cierra el result set, la sentencia y la conexión, incluso cuando algo va mal:

```java
String sql = "SELECT id, name, shop, skeins FROM Yarn WHERE id = ?";
try (Connection connection = connect();
        PreparedStatement statement = connection.prepareStatement(sql)) {
    statement.setInt(1, id);
    try (ResultSet rows = statement.executeQuery()) {
        // rows.next() moves to the next row, and is false when there are no more.
    }
} catch (SQLException e) {
    throw new IllegalStateException("Couldn't read yarn " + id, e);
}
```

`SQLException` es una checked exception, y los métodos de `YarnDao` no la declaran, así que captúrala en cada método y lanza una `IllegalStateException` con la `SQLException` como causa, como arriba. Nunca pegues un valor al texto SQL con `+`: un hilo como `Granny's merino` lo rompería, y algunas pruebas comprueban exactamente eso.

Cada prueba crea una base de datos nueva y vacía en memoria con una URL como `jdbc:h2:mem:yarnstash-test-7;DB_CLOSE_DELAY=-1`, así que toda prueba parte de cero y no queda ningún archivo suelto. (Una base de datos H2 en memoria normalmente desaparece cuando se cierra su última conexión; `DB_CLOSE_DELAY=-1` la mantiene mientras se ejecutan las pruebas.) Algunas pruebas además miran dentro de la tabla con JDBC directo, pasando por encima de tu DAO, así que tu DAO debe guardar de verdad sus datos en la base de datos y no en una lista propia.

### Paso 0: ejecutar las pruebas

Ejecuta `mvn test` en la carpeta del proyecto (mira "Ejecutar las pruebas" más abajo). Compila todo y ejecuta 66 pruebas, y la mayoría fallan. Ese es el punto de partida: las pruebas que fallan son tu lista de tareas.

### Paso 1: crear la tabla

En el constructor, crea la tabla `Yarn` si aún no existe. Sus columnas:

| Columna | Tipo SQL | Qué guarda |
| --- | --- | --- |
| `id` | `INT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY` | El id de la línea. La base de datos reparte 1, 2, 3... y nunca vuelve a dar el id de una fila borrada. |
| `name` | `VARCHAR(100) NOT NULL` | El nombre del hilo, como `Gray alpaca`: texto de hasta 100 caracteres, nunca ausente. |
| `shop` | `VARCHAR(100) NOT NULL` | De dónde lo trajiste. |
| `skeins` | `INT NOT NULL` | Cuántas madejas. |

El SQL empieza con `CREATE TABLE IF NOT EXISTS Yarn (` y lista las columnas separadas por comas. El `IF NOT EXISTS` importa: cuando arrancas el programa por segunda vez, la tabla ya está ahí con tu lana dentro, y el constructor debe dejarla tal cual. Ejecuta la sentencia con `executeUpdate()`, y convierte una `SQLException` en una `IllegalStateException`.

Lo comprueba `SchemaTest`.

### Paso 2: add y findById

`add(name, shop, skeins)` guarda un hilo nuevo y devuelve su id.

1. Primero comprueba los valores. Lanza una `IllegalArgumentException` con un mensaje que diga qué está mal si el nombre o la tienda están vacíos o solo con espacios (`isBlank()`), o miden más de 100 caracteres una vez quitados los espacios del principio y del final (las columnas guardan 100), o si `skeins` es menor que 1. Comprueba antes de tocar la base de datos, para que un hilo rechazado nunca se guarde ni consuma un id. (Sin la comprobación de longitud, H2 rechaza él mismo el texto largo con una `SQLException`, que sale de tu DAO como `IllegalStateException` y para el programa.)
2. Guarda el nombre y la tienda sin los espacios de su principio y final (`trim()`).
3. El SQL: `INSERT INTO Yarn (name, shop, skeins) VALUES (?, ?, ?)`. No lleva id: la base de datos lo elige.
4. Para recuperar ese id, prepara la sentencia con `connection.prepareStatement(sql, Statement.RETURN_GENERATED_KEYS)` (importa `java.sql.Statement`). Tras `executeUpdate()`, `statement.getGeneratedKeys()` devuelve un `ResultSet` con una fila: llama a `next()` una vez, y `getInt(1)` es el id. Cierra también ese result set.

`findById(id)` devuelve el hilo con ese id, o `null` si no hay ninguno. El SQL es `SELECT id, name, shop, skeins FROM Yarn WHERE id = ?`. Si `rows.next()` es `true`, crea un `Yarn` desde la fila con `rows.getInt("id")`, `rows.getString("name")` y demás; si es `false`, no existe esa fila. Un pequeño método privado que cree un `Yarn` de la fila actual te servirá también en los pasos siguientes.

Lo comprueba `AddAndFindTest`.

### Paso 3: list y search

`list()` devuelve todos los hilos, el id más pequeño primero: `SELECT id, name, shop, skeins FROM Yarn ORDER BY id`, y un bucle `while (rows.next())` que añade un `Yarn` a un `ArrayList` nuevo por cada fila. SQL no promete ningún orden en particular salvo que se lo pidas con `ORDER BY`. H2 suele dar las filas en orden de id de todos modos, pero no cuentes con ello: una prueba cambia la tabla para que no sea así.

`search(text)` devuelve los hilos cuyo nombre contiene el texto, sin distinguir mayúsculas y minúsculas, el id más pequeño primero. `ALPACA` encuentra `Gray alpaca`, `oo` encuentra `Cotton bloom`, y un texto vacío encuentra todos los hilos. Puedes hacerlo en SQL o en Java:

- En SQL, `LOWER(name)` es el nombre en minúsculas, y `LOCATE(?, LOWER(name)) > 0` es verdadero cuando el valor está en algún sitio dentro (`LOCATE` da la posición donde empieza, contada desde 1, o 0 si no está). Da el valor en minúsculas, o escribe `LOWER(?)`.
- O en Java: recorre `list()` y quédate con los hilos cuyo `getName().toLowerCase()` contenga `text.toLowerCase()`.

La vía SQL deja que la base de datos haga el trabajo, lo que importa cuando una tabla tiene un millón de filas; con unos cientos de hilos, cualquiera vale. (Puede que conozcas `LIKE` de otro sitio. Con `LIKE`, un `%` en el texto significa "cualquier cosa" y un `_` significa "cualquier carácter", así que buscar `_` encontraría todos los hilos. Para usarlo, tendrías que poner un carácter de escape antes de cada `%`, `_` y carácter de escape del texto, y nombrarlo con `ESCAPE`. `LOCATE` o la vía Java son más simples, y una prueba comprueba que `%` y `_` son texto normal.)

Lo comprueba `ListAndSearchTest`.

### Paso 4: update y remove

`update(yarn)` cambia el nombre, la tienda y el número de madejas de la fila con el id del hilo: `UPDATE Yarn SET name = ?, shop = ?, skeins = ? WHERE id = ?`. Comprueba los valores y recorta los textos igual que `add` (mueve las comprobaciones a un método privado que usen ambos). `executeUpdate()` devuelve cuántas filas cambiaron, así que `update` devuelve `true` cuando eso es más de 0, y `false` cuando no había ningún hilo con ese id.

`remove(id)` borra la fila con ese id, `DELETE FROM Yarn WHERE id = ?`, y devuelve `true` si desapareció alguna fila, `false` si no había ninguna.

Lo comprueba `UpdateAndRemoveTest`. Una de sus pruebas borra el último hilo y añade uno nuevo: el nuevo recibe un id nuevo, no el del borrado. La columna identity te lo da hecho.

### Paso 5: los totales

`totalsByName()` devuelve un mapa del nombre de cada hilo al número total de madejas, como `{Gray alpaca=3, Cotton bloom=6}`. Un nombre se escribe exactamente como se guardó, así que `Merino` y `merino` son dos claves distintas. En SQL, `GROUP BY` hace una fila de cada grupo de filas con el mismo valor, y `SUM` suma una columna dentro de cada grupo:

```text
SELECT name, SUM(skeins) AS total FROM Yarn GROUP BY name
```

Cada fila de la respuesta trae un nombre y su total (`rows.getInt("total")`); ponlos en un `HashMap`. O usa `list()` y suma los números en Java, como en el módulo 31.

Lo comprueba `TotalsTest`. Cuando pasan las 66 pruebas, has terminado: ejecuta el programa y añade tu propia lana.

## Ejecutar las pruebas

En una terminal, en la carpeta del proyecto (la que tiene `pom.xml`):

```shell
mvn test
```

La primera vez, Maven descarga JUnit, H2 y sus plugins, así que necesita conexión y tarda un minuto o dos. Las pruebas fallan al principio: es lo esperado, y cada paso de arriba hace que pasen más. Al final Maven imprime cuántas se ejecutaron y cuáles fallaron, con el mensaje de cada una. Cuando pasan todas, dice `BUILD SUCCESS`.

Para ejecutar solo las pruebas de un paso, nombra la clase de pruebas:

```shell
mvn test -Dtest=SchemaTest
```

En un IDE como IntelliJ IDEA o Eclipse, también puedes hacer clic derecho en una clase de pruebas o en la carpeta `src/test/java` y ejecutar las pruebas desde ahí.

## Ejecutar el programa

```shell
mvn compile exec:java
```

Esto compila el código y arranca `yarnstash.Main` (el `pom.xml` lo nombra). El programa crea el archivo `yarnstash.mv.db` en la carpeta del proyecto la primera vez, y lo reutiliza cada vez después. Escribe `quit` para parar. Para empezar de cero con el alijo vacío, borra `yarnstash.mv.db` mientras el programa no se esté ejecutando. El `.gitignore` mantiene ese archivo fuera de tu repositorio.

Antes de que escribas los pasos, un comando cuyo método aún no está escrito para el programa con una `UnsupportedOperationException`. Ejecútalo otra vez tras cada paso para ver qué funciona.

## Subirlo a GitHub (opcional)

La carpeta `.github/workflows/` guarda un workflow de GitHub Actions, `test.yml`. En tu propio repositorio de GitHub, GitHub ejecuta `mvn -B test` en sus propios ordenadores cada vez que haces push, así que puedes ver que las pruebas pasan en algún sitio que no sea tu ordenador.

1. En [github.com](https://github.com), crea un repositorio nuevo (el **+** de arriba, luego **New repository**). Dale un nombre, como `yarn-stash`. Déjalo vacío: sin README, sin .gitignore.
2. Pon los archivos del proyecto en la raíz del repositorio, de modo que `pom.xml` y la carpeta `.github` queden arriba del todo. Sin la carpeta `.github`, no se ejecuta nada.
   - **Con git** (en la carpeta del proyecto):

     ```shell
     git init
     git add .
     git commit -m "Start the yarn stash"
     git branch -M main
     git remote add origin https://github.com/YOUR-NAME/yarn-stash.git
     git push -u origin main
     ```

     El `.gitignore` mantiene `target/` y el archivo de la base de datos fuera del repositorio.

     La primera vez que uses git en un ordenador, dile tu nombre y tu correo, o `git commit` se detiene con "Author identity unknown":

     ```shell
     git config --global user.name "Your Name"
     git config --global user.email you@example.com
     ```

     El primer `git push` te pide iniciar sesión, y GitHub no acepta ahí la contraseña de tu cuenta. Git para Windows abre una ventana del navegador para que inicies sesión. En macOS y Linux, inicia sesión antes con [GitHub CLI](https://cli.github.com) (`gh auth login`, y déjalo configurar git), o pega un [token de acceso personal](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens) cuando git pida la contraseña. [GitHub Desktop](https://desktop.github.com) también inicia sesión por ti.
   - **En el navegador**: en la página del repositorio nuevo, elige **uploading an existing file** y arrastra los archivos y carpetas del proyecto, luego **Commit changes**. No subas `target/` ni `yarnstash.mv.db`. Las carpetas cuyo nombre empieza por un punto están ocultas en macOS y Linux: pulsa `Cmd+Shift+.` en el Finder de macOS, o `Ctrl+H` en la mayoría de gestores de archivos de Linux, para ver `.github`.
3. Abre la pestaña **Actions** del repositorio. El workflow **Tests** se ejecuta tras cada push: una cruz roja significa que falla alguna prueba (abre la ejecución para ver cuáles), una marca verde significa que pasan todas. Cada push lo ejecuta otra vez, así que haz push tras cada paso y mira cómo el rojo se vuelve verde.

La app móvil de GitHub muestra la pestaña Actions y el resultado de cada ejecución, así que puedes seguir tus pruebas desde el móvil. Escribir el código, ejecutar Maven y la primera subida necesitan el ordenador.

Java Arena no puede ver tu repositorio ni tus resultados de pruebas. Son tuyos.