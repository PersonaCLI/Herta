import { describe, expect, it } from "vitest";
import { gitRuns, runsItsText, takesCommands } from "./runs-its-text.js";

/** `name`, then its words as given. */
const says = (...argv: string[]): string | null =>
  runsItsText(argv[0] as string, argv.slice(1));

describe("gitRuns — the command a git line hands git (2026-12-24)", () => {
  const runs = (line: string): string | null => {
    const [sub = "", ...args] = line.split(" ");
    return gitRuns(sub, args);
  };

  it("finds it behind each subcommand that takes one", () => {
    for (const [line, command] of [
      ["submodule foreach rm -rf x", "rm -rf x"],
      ["submodule --quiet foreach --recursive -- ls", "ls"],
      ["bisect run make test", "make test"],
      ["difftool -y -x x HEAD", "x"],
      ["difftool --extcmd=x HEAD", "x"],
      ["rebase -i --exec x HEAD~2", "x"],
      ["rebase -x x --exec=y HEAD~2", "y\nx"],
      ["filter-branch --tree-filter x --msg-filter y HEAD", "x\ny"],
      ["merge-index -o cp -a", "cp"],
      ["clone -u x . y", "x"],
    ] as const)
      expect(runs(line)?.split("\n").sort(), line).toEqual(
        command.split("\n").sort(),
      );
  });

  it("and none in the others", () => {
    for (const line of [
      "submodule foreach",
      "submodule update --init",
      "submodule status foreach",
      "bisect start",
      "bisect good run",
      "difftool HEAD",
      "rebase --onto main x",
      "add foreach",
      "commit -m run",
    ])
      expect(runs(line), line).toBeNull();
  });
});

describe("runsItsText — words that may hold a command (2026-12-24)", () => {
  it("awk: a program that runs, writes or stands elsewhere", () => {
    for (const program of [
      'BEGIN { system("x") }',
      'BEGIN { system ("x") }',
      '{ print | "sh" }',
      '{ print > "out" }',
      '{ printf "%s", $1 >> "out" }',
      '{ "date" | getline d }',
      '{ getline l < "../x" }',
      '@include "x.awk"; { print }',
      '{ f = "system"; @f("x") }',
      // Said in a string, it counts all the same (2026-12-25).
      '$1 == "system(x)" { print }',
    ])
      expect(says("awk", program, "a.txt"), program).not.toBeNull();
    expect(says("awk", "-f", "x.awk", "a.txt")).not.toBeNull();
    expect(says("gawk", "-e", "{ print }", "a.txt")).not.toBeNull();
    expect(says("gawk", "--file=x.awk")).not.toBeNull();
    for (const program of [
      "{ print $2 }",
      "/system\\(/ { n++ } END { print n }",
      "$3 > 5 { print $1 }",
      "{ if ($1 > 2 || $2 > 3) print $1 }",
      '{ printf "%s > %s\\n", $1, $2 }',
      "NR % 2",
    ])
      expect(says("awk", program, "a.txt"), program).toBeNull();
    expect(says("awk", "-F", ":", "-v", "n=2", "{ print $n }")).toBeNull();
  });

  it("awk: an option that brings a program, or writes a file (2026-12-25)", () => {
    for (const line of [
      "awk -W exec=x.awk",
      "awk -Wsource=x",
      "gawk --exec=x.awk",
      "mawk -W exec x.awk",
      "gawk -D {print}",
      "gawk -d {print}",
      "gawk -d../x {print}",
      "gawk -o {print}",
      "gawk -p../x {print}",
      "gawk --dump-variables=../x {print}",
      "gawk --pretty-print=../x {print}",
      "gawk --prof=../x {print}",
    ])
      expect(says(...line.split(" ")), line).not.toBeNull();
    for (const line of [
      "gawk -n {print}",
      "awk -F, {print}",
      "awk -vd=1 {print}",
    ])
      expect(says(...line.split(" ")), line).toBeNull();
  });

  it("sed: a script that runs a command or writes another file", () => {
    for (const script of [
      "s/a/b/e",
      "1e date",
      "w out.txt",
      "s/a/b/w out.txt",
      "r ../x",
    ])
      expect(says("sed", "-i", script, "a.txt"), script).not.toBeNull();
    expect(says("sed", "-f", "x.sed", "a.txt")).not.toBeNull();
    expect(says("sed", "-n", "-e", "p", "-e", "1e x", "a")).not.toBeNull();
    // BSD's `-i ''` takes the word before the script.
    expect(says("sed", "-i", "", "1e x", "a.txt")).not.toBeNull();
    for (const script of [
      "s/a/b/g",
      "s|a/b|c|",
      "2,5d",
      "/x/,/y/p",
      "$!N; P; D",
      "s/a/b/; s/c/d/",
      "a\\\ntext",
    ])
      expect(says("sed", "-i", script, "a.txt"), script).toBeNull();
    expect(says("sed", "-i", "", "s/a/b/", "a.txt")).toBeNull();
    expect(says("gsed", "-n", "5p", "a.txt")).toBeNull();
  });

  it("an option that names a program, glued, bundled or shortened", () => {
    for (const line of [
      "tar -xf a.tgz --to-command=./x",
      "tar -xf a.tgz --to-com ./x",
      "tar xIf ./x a.tgz",
      // An option takes the `--` for its value (2026-12-25).
      "tar -xf -- --to-command=./x",
      "tar -C -- -xf a.tar --to-command=./x",
      "tar xfK a.tar -- --to-command=./x",
      "awk -F -- -e {print}",
      "awk --field-separator -- --source={print}",
      "tar -cf a.tar --checkpoint-action=exec=./x .",
      "zip -T -TT ./x a.zip b",
      "rsync -ae ./x a b",
      "rsync --rsh=./x a b",
      "split --filter=./x a",
      "install --strip-program=./x a b",
      "cargo run --config ./x",
      "cmake -P x.cmake",
      "cmake -E env ./x",
      "go build -toolexec=./x",
      "npm run build --script-shell=./x",
      "npm run build --browser=./x",
      "npm init --init-module ./x",
      "pnpm --config.script-shell=./x run build",
      "gradle build --init-script ./x",
      "gradlew -I ./x build",
      "gradle -Dorg.gradle.jvmargs=x build",
      "mvn exec:exec -Dexec.executable=./x",
      "dotnet build /p:PreBuildEvent=x",
      "msbuild -property:Version=1;CustomBeforeMicrosoftCommonTargets=x",
      "dotnet build -rp:PreBuildEvent=x",
      "dotnet build -restoreProperty:CustomBeforeMicrosoftCommonTargets=x",
      "dotnet build -p:OutDir=..%2Foutside",
      "dotnet build @x.rsp",
      "msbuild /logger:Evil,./x.dll",
      "dotnet build -l:./x.dll",
    ])
      expect(says(...line.split(" ")), line).not.toBeNull();
    for (const line of [
      "tar -xzf a.tgz",
      "tar czf a.tgz src",
      "tar -tvf a.tgz -C sub",
      "zip -r a.zip src",
      "rsync -av a b",
      "split -l 10 a",
      "cargo run --release",
      "cargo run --release -- --config x",
      "npm run build -- --shell x",
      "cmake --build out",
      "cmake -S . -B out",
      "go build ./...",
      "npm run build",
      "gradle build -Pa=b",
      "mvn package -DskipTests",
      "dotnet build -c Release -p:Configuration=Release",
      "dotnet build -p:DefineConstants=A%3BB -v:m",
      "dotnet test --logger trx",
      "dotnet test --logger console;verbosity=detailed",
      "dotnet run",
      "dotnet test",
      "7z x a.7z",
      "unzip -o a.zip",
      "yq .a x.yml",
      "prettier --write a",
      "constructor x",
    ])
      expect(says(...line.split(" ")), line).toBeNull();
  });

  it("an archive that may write anywhere, a file that is run, a text that opens another", () => {
    for (const line of [
      "tar -xPf a.tar",
      "tar xPf a.tar",
      "tar --absolute-names -xf a.tar",
      "7z x -spf a.7z",
      "unzip -: a.zip",
      'yq load("x") a.yml',
    ])
      expect(says(...line.split(" ")), line).not.toBeNull();
  });

  it("what it is fed is a text of commands to a database client, too", () => {
    for (const name of ["sqlite3", "psql", "mysql", "redis-cli", "dc"])
      expect(takesCommands(name), name).toBe(true);
    for (const name of ["prettier", "sort", "constructor"])
      expect(takesCommands(name), name).toBe(false);
  });

  it("a database's own language", () => {
    for (const argv of [
      ["sqlite3", "a.db", ".shell x"],
      ["sqlite3", "a.db", ".system x"],
      ["sqlite3", "a.db", ".output |x"],
      ["sqlite3", "a.db", "select writefile('a', b) from c"],
      ["sqlite3", "-init", "x.sql", "a.db"],
      ["sqlite3", "a.db", "select readfile('../x')"],
      ["sqlite3", "a.db", "attach '../x.db' as y"],
      ["sqlite3", "a.db", "vacuum into '../x.db'"],
      ["psql", "-c", "\\! x"],
      ["psql", "-c", "\\o ../x"],
      ["psql", "-c", "select 1 \\g ../x"],
      ["psql", "-c", "copy t to program 'x'"],
      ["psql", "-o", "../x"],
      ["psql", "--file=../x.sql"],
      ["mysql", "-e", "system x"],
      ["mysql", "-e", "\\! x"],
      ["mysql", "-e", "select 1 into outfile '/tmp/x'"],
      ["mysql", "-e", "load data infile '/etc/x' into table t"],
      ["dc", "-e", "!x"],
    ])
      expect(says(...argv), argv.join(" ")).not.toBeNull();
    for (const argv of [
      ["sqlite3", "a.db", ".tables"],
      ["sqlite3", "a.db", "select * from t"],
      ["psql", "-c", "select 1"],
      ["psql", "-d", "app", "-c", "select 1"],
      ["mysql", "-e", "show tables"],
      ["dc", "-e", "1 2 + p"],
    ])
      expect(says(...argv), argv.join(" ")).toBeNull();
  });
});
