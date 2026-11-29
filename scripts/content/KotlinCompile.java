// Compiles many small Kotlin programs in one JVM, for the content build (scripts/build-content.mjs).
//
// Usage: java -cp kotlin-compiler.jar KotlinCompile.java <jobs folder> <stdlib jar> <job> [<job> ...]
//
// Each job is a folder <jobs folder>/<job>/src holding .kt files. For each job this runs the
// embeddable Kotlin compiler (K2JVMCompiler, the same compiler the kotlinc command runs) and
// writes <job>/result.txt: the compiler's exit code on the first line (0 success, 1 compile
// errors, 2 internal error - the same codes the kotlinc command exits with), then every
// diagnostic, with the sources' folder prefix removed so messages read "Main.kt:3:5 error: ...",
// as JavaCheck.java does for javac. The sources' folder is the class path root (kotlinc's "."
// default) and a <job>/classpath.txt adds libraries to it (JUnit, JavaFX), as "-cp .:junit.jar"
// would. The Kotlin stdlib jar comes as an argument: -no-stdlib keeps the compiler from adding
// one from a kotlinc installation, so every program compiles against the one pinned build.
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.stream.Stream;
import org.jetbrains.kotlin.cli.common.ExitCode;
import org.jetbrains.kotlin.cli.jvm.K2JVMCompiler;

public class KotlinCompile {
    public static void main(String[] args) throws IOException {
        Path root = Path.of(args[0]).toAbsolutePath();
        Path stdlib = Path.of(args[1]).toAbsolutePath();
        for (int i = 2; i < args.length; i++) {
            Path job = root.resolve(args[i]);
            Path src = job.resolve("src");
            List<String> files = new ArrayList<>();
            try (Stream<Path> walk = Files.walk(src)) {
                walk.filter(p -> p.toString().endsWith(".kt")).sorted().forEach(p -> files.add(p.toString()));
            }
            // The sources' folder on the class path (kotlinc's "." default), libraries from
            // classpath.txt next to it, and the pinned stdlib jar - the compiler adds no other.
            StringBuilder classPath = new StringBuilder(src.toString());
            Path libs = job.resolve("classpath.txt");
            if (Files.exists(libs)) classPath.append(java.io.File.pathSeparator).append(Files.readString(libs).trim());
            if (Files.exists(stdlib)) classPath.append(java.io.File.pathSeparator).append(stdlib);
            List<String> options = new ArrayList<>(List.of(
                "-no-stdlib", "-jvm-target", "21",
                "-d", job.resolve("classes").toString(),
                "-classpath", classPath.toString()));
            options.addAll(files);

            ByteArrayOutputStream out = new ByteArrayOutputStream();
            ExitCode code = new K2JVMCompiler().execFullPathsInMessages(new PrintStream(out, true, StandardCharsets.UTF_8), options.toArray(new String[0]));
            String text = out.toString(StandardCharsets.UTF_8).replace(src + "/", "");
            Files.writeString(job.resolve("result.txt"), code.getCode() + "\n" + text, StandardCharsets.UTF_8);
        }
    }
}