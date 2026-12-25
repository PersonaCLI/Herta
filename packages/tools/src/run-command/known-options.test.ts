import { describe, expect, it } from "vitest";
import {
  atDashes,
  besidesTheRun,
  branchLists,
  comparedByDiff,
  gitOpens,
  gluedTo,
  gluedValue,
  hatchOf,
  isLong,
  lettersOf,
  mayLeave,
  mayOpen,
  operandsOf,
  optionsEnd,
  outputOperand,
  printsEnvironments,
  readsUnnamedFiles,
  savesTo,
  unaccountedOption,
  valuesOf,
  walksThroughLinks,
} from "./known-options.js";

/** A line's words, cut at blanks. */
const w = (line: string): string[] => line.split(" ").filter((x) => x !== "");
/** A table of lines: the program, or git and its subcommand, stands first. */
const hatch = (line: string): string | null => {
  const [name = "", ...args] = w(line);
  return name === "git"
    ? hatchOf("git", args.slice(1), args[0])
    : hatchOf(name, args);
};

describe("reading an option word the way the program does (2026-12-24)", () => {
  it("isLong takes the full name, a value behind it, and any shortening", () => {
    for (const word of ["--output", "--output=x", "--out", "--o", "--ou=x"])
      expect(isLong(word, "--output"), word).toBe(true);
    for (const word of ["--", "-o", "--outputs", "--open", "output"])
      expect(isLong(word, "--output"), word).toBe(false);
  });

  it("lettersOf reads a bundle up to the letter that takes a value", () => {
    expect(lettersOf("-abc")).toEqual(["a", "b", "c"]);
    expect(lettersOf("-nO./x.sh", "O")).toEqual(["n", "O"]);
    expect(lettersOf("--all")).toEqual([]);
    expect(lettersOf("-")).toEqual([]);
    expect(lettersOf("a")).toEqual([]);
  });

  it("gluedValue is what stands behind the letter in its word", () => {
    expect(gluedValue("-tdir", "t")).toBe("dir");
    expect(gluedValue("-vtdir", "t")).toBe("dir");
    expect(gluedValue("-t", "t")).toBeNull();
    expect(gluedValue("-v", "t")).toBeNull();
    // `-S` took the rest, `t` among it.
    expect(gluedValue("-Stdir", "t", "tS")).toBeNull();
  });

  it("valuesOf finds a value glued, apart, bundled and behind a shortened name", () => {
    const to = { long: "--target-directory", letter: "t", valued: "tS" };
    for (const line of [
      "-tdir a",
      "-t dir a",
      "-vtdir a",
      "-vt dir a",
      "--target-directory=dir a",
      "--target-directory dir a",
      "--target dir a",
      "--t=dir a",
    ])
      expect(valuesOf(w(line), to), line).toEqual(["dir"]);
    expect(valuesOf(w("-Stdir a"), to)).toEqual([]);
    expect(valuesOf(["-t"], to)).toEqual([]);
  });

  it("operandsOf sorts the operands out, wherever they stand", () => {
    expect(operandsOf(w("a -v b - c"))).toEqual(["a", "b", "-", "c"]);
    expect(operandsOf(w("-o out in"), "o")).toEqual(["in"]);
    expect(operandsOf(w("-oout in"), "o")).toEqual(["in"]);
    expect(operandsOf(w("--key 2 in"), "", ["--key"])).toEqual(["in"]);
    expect(operandsOf(w("--key=2 in"), "", ["--key"])).toEqual(["in"]);
    expect(operandsOf(w("a -- -o b"), "o")).toEqual(["a", "-o", "b"]);
    // An option nobody knows leaves its value among the operands.
    expect(operandsOf(w("--nobody x in"))).toEqual(["x", "in"]);
  });

  it("gluedTo cuts at the letter that takes the value", () => {
    expect(gluedTo("grep", "-nf/etc/passwd")).toBe("/etc/passwd");
    expect(gluedTo("grep", "-f/etc/passwd")).toBe("/etc/passwd");
    expect(gluedTo("grep", "--file=/etc/passwd")).toBe("/etc/passwd");
    expect(gluedTo("nl", "-b/etc")).toBe("/etc");
    expect(gluedTo("grep", "-n")).toBeNull();
    expect(gluedTo("grep", "--count")).toBeNull();
  });
});

describe("mayOpen — the words of a reader that may name a file (2026-12-24)", () => {
  const opened = (line: string, expanded = ""): string[] => {
    const [program = "", ...args] = w(line);
    return mayOpen(program, args, (word) => word === expanded);
  };

  it("a pattern that leaves something out names none", () => {
    for (const line of [
      "grep -n --exclude-dir=.git x f",
      "grep -n --exclude-dir .git --include=*.ts x f",
      "grep x --exclude=.env f",
      "du --exclude=.git f",
      "ls --ignore=.git --hide .env f",
      "diff --exclude=.git -x .env -L .git f",
      "rg --glob=!.git -g !.env --iglob !.git x f",
      "find f -path ./.git -prune -o -not -iname .env",
    ])
      expect(opened(line), line).toEqual(
        line.startsWith("find") ? expect.arrayContaining(["f"]) : ["f"],
      );
    expect(opened("find . -path ./.git -prune -o -print")).toEqual(["."]);
  });

  it("nor does what grep and rg look for", () => {
    for (const line of [
      "grep .git f",
      "grep -n .git f",
      "grep --line-number .git f",
      "grep -A 3 .git f",
      "grep -e .git f",
      "grep -ne .git f",
      "grep f -e .git",
      "grep --regexp .git f",
      "grep -- .git f",
      "rg .git f",
    ])
      expect(opened(line), line).toEqual(
        line.includes("-A") ? ["3", "f"] : ["f"],
      );
  });

  it("a file behind an option is one, and is not taken for the pattern", () => {
    for (const line of [
      "grep -f key x",
      "grep -nfkey x",
      "grep --file=key x",
      "grep --file key x",
      "grep --exclude-from=key y x",
      "grep --exclude-from key y x",
      "grep --exclude-f key y x",
      "diff -X key x",
      "diff --exclude-from=key x",
      "diff --from-file=key x",
      "du -X key x",
      "rg key --files x",
      "rg --files key x",
      "find key -name y -newer x",
      "sort key x",
      "cat -- key x",
    ])
      expect(opened(line), line).toEqual(expect.arrayContaining(["key", "x"]));
  });

  it("a `--` that an option took for its value ends nothing (2026-12-25)", () => {
    for (const line of [
      "grep --exclude -- -e . key",
      "grep --include -- -e . key",
      "rg -g -- -e . key",
      "rg --glob -- -fkey x",
      "diff -x -- key a",
      "ls --hide -- key",
      "sort -k -- key",
    ])
      expect(opened(line), line).toContain("key");
    expect(opened("grep -n -- .git f")).not.toContain(".git");
    expect(optionsEnd(w("a -- b"))).toBe(1);
    expect(optionsEnd(w("-- b"))).toBe(0);
    expect(optionsEnd(w("-x -- b"))).toBe(3);
    expect(optionsEnd(w("-x -- b -- c"))).toBe(3);
    expect(optionsEnd(w("- -- b"))).toBe(1);
    expect(optionsEnd([])).toBe(0);
  });

  it("of what the shell expands, all may", () => {
    expect(opened("grep lnk/* f")).toEqual(["f"]);
    expect(opened("grep lnk/* f", "lnk/*")).toEqual(["lnk/*", "f"]);
    expect(opened("grep -e lnk/* f", "lnk/*")).toEqual(["lnk/*", "f"]);
    expect(opened("find . -name lnk/*", "lnk/*")).toEqual([".", "lnk/*"]);
  });
});

describe("hatchOf — an option that does more than its program is trusted for", () => {
  it("is found in every spelling the program takes (2026-12-24)", () => {
    for (const [line, named] of [
      ["git grep -O./x.sh a", "-O"],
      ["git grep -nO./x.sh a", "-O"],
      ["git grep --open-files-in-pager=./x a", "--open-files-in-pager"],
      ["git grep --open=./x a", "--open (short for --open-files-in-pager)"],
      ["git diff --output=x", "--output"],
      ["git diff --outpu=x", "--outpu (short for --output)"],
      ["git blame --conten=x f", "--conten (short for --contents)"],
      ["git log --ext-diff", "--ext-diff"],
      ["git cat-file --textc a", "--textc (short for --textconv)"],
      ["git cat-file --filter a", "--filter"],
      ["sort -o out in", "-o"],
      ["sort -uoout in", "-o"],
      ["sort --out x in", "--out (short for --output)"],
      ["sort --files0-from=x", "--files0-from"],
      ["file -bC", "-C"],
      ["file --files=x", "--files (short for --files-from)"],
      ["md5sum -bc list", "-c"],
      ["sha256sum --ch list", "--ch (short for --check)"],
      ["xxd -revert x", "-revert"],
      ["rg --pre=./x y", "--pre"],
      ["ripgrep --pre ./x y", "--pre"],
      ["npm --script-shell=./x", "--script-shell"],
      ["npm -script-shell=./x", "-script-shell"],
      ["npm --node-opt=x", "--node-opt (short for --node-options)"],
      ["npm --no-ignore-scripts", "--no-ignore-scripts"],
      ["npm --ignore-scripts=false", "--ignore-scripts"],
      ["npm -C sub", "-C"],
      ["pnpm --config.script-shell=./x", "--config.script-shell"],
      ["node --test_reporter=./x", "--test_reporter"],
      ["go -exec=./x", "-exec"],
      ["go --toolexec ./x", "--toolexec"],
      ["go -o=x", "-o"],
      ["pytest -qp x", "-p"],
      ["pytest -c x.ini", "-c"],
      ["cargo -Zunstable", "-Z"],
      ["cargo --config ./x", "--config"],
      ["date -f x", "-f"],
      ["date -us x", "-us"],
      ["date --fil=x", "--fil"],
      ["date 010100002000", "010100002000"],
      ["find . -files0-from x", "-files0-from"],
      ["ss -K", "-K"],
      ["wc --files0=x", "--files0 (short for --files0-from)"],
      ["du --files0-from x", "--files0-from"],
    ] as const)
      expect(hatch(line), line).toBe(named);
  });

  it("takes the value of another option for one, and so asks once too often", () => {
    expect(hatch("git grep -e -O")).toBe("-O");
    expect(hatch("pytest -k -p")).toBe("-p");
    expect(readsUnnamedFiles("rg", w("-e -uu a"))).toBe(true);
  });

  it("leaves the ordinary spellings alone", () => {
    for (const line of [
      "git log --oneline -n 5",
      "git log --text",
      "git log -S-O",
      "git diff --stat",
      "git grep -nE x",
      "git show --stat HEAD",
      "sort -k2,2n -t: in",
      // `-to` is a separator, `-ko` a key.
      "sort -to in",
      "file -b x",
      "file -F: x",
      "md5sum -b x",
      "rg --pretty x",
      "npm --silent",
      "npm --global",
      "npm --prefer-offline",
      "go -v ./...",
      "pytest -kp",
      "date +%F",
      "date -d yesterday",
      "date -j -f %F 2026-01-01 +%s",
      "xxd -l 32 x",
      "ss -tlnp",
      "ls -la",
      "nobody --output=x",
    ])
      expect(hatch(line), line).toBeNull();
  });
});

describe("reads that go further than their words", () => {
  it("a search that walks the tree, or drops rg's own rules", () => {
    const reads = (line: string): boolean => {
      const [name = "", ...args] = w(line);
      return readsUnnamedFiles(name, args);
    };
    for (const line of [
      "grep -r x .",
      "grep -Rn x .",
      "grep -nr x .",
      "grep --recurs x .",
      "grep --dereference-rec x",
      "grep -d recurse x",
      "grep -nd rec x",
      "grep --directories=recurse x",
      "rg -uu x",
      "rg -nu x",
      "rg --hidden x",
      "rg --no-ignore-vcs x",
      "rg -L x",
      "rg -. x",
      "rg --type=all x",
      "rg -g .env* x",
      "rg -g * x",
      "rg --iglob .ENV x",
      "rg -g *.{ts,env} x",
    ])
      expect(reads(line), line).toBe(true);
    for (const line of [
      "grep -n x a",
      "grep -A3 x a",
      "grep -d skip x a",
      "grep -fr a",
      "rg x",
      "rg -g *.ts x",
      "rg -g !node_modules x",
      "rg -g *.{ts,tsx} x",
      "rg -g src/package.json x",
      "rg -euu a",
      "rg -tts x",
      "ls -R",
    ])
      expect(reads(line), line).toBe(false);
  });

  it("a walk through every link of a tree", () => {
    for (const line of [
      "ls -RL .",
      "ls -lRL",
      "ls --recurs -L",
      "du -L",
      "du -shL",
    ]) {
      const [name = "", ...args] = w(line);
      expect(walksThroughLinks(name, args), line).toBe(true);
    }
    // Git Bash hands `//R` on as `/R` (2026-12-25).
    for (const line of ["where /R . x", "where //r . x", "where /Q /R . x"]) {
      const [name = "", ...args] = w(line);
      expect(walksThroughLinks(name, args), line).toBe(true);
    }
    for (const line of ["where node", "ls -R", "ls -L", "du -sh", "cat -L"]) {
      const [name = "", ...args] = w(line);
      expect(walksThroughLinks(name, args), line).toBe(false);
    }
  });

  it("ps with the environments of the processes", () => {
    for (const line of ["eww", "auxe", "-E", "axe -o pid", "-A -o pid e"])
      expect(printsEnvironments(w(line)), line).toBe(true);
    for (const line of [
      "-ef",
      "-e",
      "aux",
      "-o etime",
      "o etime",
      "--sort etime",
      "-u me",
      "-p 5",
    ])
      expect(printsEnvironments(w(line)), line).toBe(false);
  });

  it("the second operand of uniq and xxd is written", () => {
    expect(outputOperand("uniq", w("in out"))).toBe("out");
    expect(outputOperand("uniq", w("- out"))).toBe("out");
    expect(outputOperand("uniq", w("-f 1 in out"))).toBe("out");
    expect(outputOperand("uniq", w("-f 1 in"))).toBeNull();
    expect(outputOperand("uniq", w("in -"))).toBeNull();
    expect(outputOperand("xxd", w("-l 32 in out"))).toBe("out");
    expect(outputOperand("xxd", w("-l 32 in"))).toBeNull();
    expect(outputOperand("xxd", w("-- in out"))).toBe("out");
    expect(outputOperand("sort", w("in out"))).toBeNull();
    // Where two files match, the second one is (2026-12-25).
    expect(outputOperand("uniq", w("-c a*"))).toBe("a*");
    expect(outputOperand("uniq", w("- *"))).toBe("*");
    expect(outputOperand("xxd", w("-l 32 a?"))).toBe("a?");
    expect(outputOperand("xxd", [])).toBeNull();
  });

  it("the files a fetch or a run of the tests is told to write (2026-12-25)", () => {
    const saves = (line: string): string[] => {
      const [name = "", ...args] = w(line);
      return [...new Set(savesTo(name, args))].sort();
    };
    for (const [line, places] of [
      ["curl -o x http://a", "x"],
      ["curl -sox http://a", "x"],
      ["curl --outp x http://a", "x"],
      ["curl -c jar -Dhead --trace t http://a", "head jar t"],
      ["curl --etag-save e --libcurl l http://a", "e l"],
      ["wget -O x http://a", "x"],
      ["wget -Pdir http://a", "dir"],
      ["wget --output-doc=x http://a", "x"],
      ["go test -coverprofile=c ./...", "c"],
      ["go test --coverprofile c ./...", "c"],
      ["go test -run X -o ./t", "./t"],
      ["pytest --junitxml=x", "x"],
      ["pytest --junit-xml x", "x"],
      ["pytest --cov-report=html:site", "site"],
      ["pytest --log-file x", "x"],
    ] as const)
      expect(saves(line), line).toEqual(places.split(" "));
    for (const line of [
      "curl -d @x http://a",
      "curl -O http://a",
      "go test -v ./...",
      "pytest -q tests",
      "npm -o x",
    ])
      expect(saves(line), line).toEqual([]);
  });

  it("the words before the dashes, and those behind", () => {
    expect(atDashes(w("a -- b -- c"))).toEqual([["a"], ["b", "--", "c"]]);
    expect(atDashes(w("a b"))).toEqual([["a", "b"], []]);
    expect(atDashes(w("--"))).toEqual([[], []]);
  });

  it("what git opens by its path", () => {
    expect(gitOpens("diff", w("a.txt b.txt"))).toEqual(["a.txt", "b.txt"]);
    expect(gitOpens("diff", w("--stat -- a b"))).toEqual(["a", "b"]);
    expect(gitOpens("blame", w("--ignore-revs-file=x f"))).toEqual(["x"]);
    expect(gitOpens("blame", w("--ignore-revs-fi x f"))).toEqual(["x"]);
    expect(gitOpens("blame", w("-Sx f"))).toEqual(["x"]);
    expect(gitOpens("grep", w("-nfx"))).toEqual(["x"]);
    expect(gitOpens("log", w("a"))).toEqual([]);
  });

  it("a path that may leave the workspace", () => {
    for (const path of ["/x", "~", "~/x", "C:x", "../x", "a/../b", "\\x", ".."])
      expect(mayLeave(path), path).toBe(true);
    // Somebody's home, and the folder the shell was in before.
    for (const path of ["~bob/x", "~-/x", "~+/x", "~2/x"])
      expect(mayLeave(path), path).toBe(true);
    for (const path of ["main..next", "a/b", "x~", "HEAD~2", "a..b/c"])
      expect(mayLeave(path), path).toBe(false);
  });
});

describe("comparedByDiff — what diff looks at (2026-12-24)", () => {
  it("names the paths wherever they are given", () => {
    for (const line of [
      "a b",
      "-u a b",
      "-U 3 a b",
      "-x c a b",
      "--from-file=a b",
      "b --to-file a",
    ])
      expect([...comparedByDiff(w(line)).paths].sort(), line).toEqual(
        expect.arrayContaining(["a", "b"]),
      );
    // It only says which files differ.
    for (const line of ["-q a b", "-rq a b", "--brief a b"])
      expect(comparedByDiff(w(line)).paths, line).toEqual([]);
  });

  it("reads how far it goes", () => {
    const at = (line: string) => {
      const { below, absentToo } = comparedByDiff(w(line));
      return { below, absentToo };
    };
    expect(at("a b")).toEqual({ below: false, absentToo: false });
    expect(at("-ur a b")).toEqual({ below: true, absentToo: false });
    expect(at("--recurs a b")).toEqual({ below: true, absentToo: false });
    expect(at("-ruN a b")).toEqual({ below: true, absentToo: true });
    expect(at("-P a b")).toEqual({ below: false, absentToo: true });
    // Behind a letter that takes a value stands that value.
    expect(at("-Ir a b")).toEqual({ below: false, absentToo: false });
  });

  it("counts a name as left out only where diff leaves it out", () => {
    const { leftOut } = comparedByDiff([
      "-x",
      "*.log",
      "--exclude=.env",
      "-xnode_?odules",
      "--exclude",
      "[ab]c",
      "-x",
      "a\\*b",
    ]);
    for (const name of [".env", "a.log", ".log", "node_modules"])
      expect(leftOut(name), name).toBe(true);
    for (const name of [".ENV", ".env.local", "a.log.txt", "ac", "a*b"])
      expect(leftOut(name), name).toBe(false);
  });

  it("a pattern of many stars does not hold the app up", () => {
    const { leftOut } = comparedByDiff(["-x", `${"*a".repeat(20)}b`]);
    const started = performance.now();
    expect(leftOut("a".repeat(255))).toBe(false);
    expect(performance.now() - started).toBeLessThan(500);
  });
});

describe("unaccountedOption — every option of a runner is known, or asks", () => {
  const first = (
    program: Parameters<typeof unaccountedOption>[0],
    line: string,
  ) => unaccountedOption(program, w(line));

  it("npm: before the dashes only", () => {
    expect(first("npm", "--silent --workspace web")).toBeNull();
    expect(first("npm", "-s -w web")).toBeNull();
    expect(first("npm", "-- --anything")).toBeNull();
    expect(first("npm", "--node-options=x")).toBe("--node-options=x");
    expect(first("npm", "-node-options=x")).toBe("-node-options=x");
    expect(first("npm", "--cafile=x")).toBe("--cafile=x");
    expect(first("npm", "-C sub")).toBe("-C");
  });

  it("pytest: its settings by name, and no file of options", () => {
    for (const line of [
      "-q -x tests",
      "-k name -vv",
      "-n4",
      "--cov=src --cov-report=term-missing",
      "-o log_cli=true",
      "-qo log_cli=true",
      "--override-ini=xfail_strict=true",
      "-o addopts=",
    ])
      expect(first("pytest", line), line).toBeNull();
    for (const [line, named] of [
      ["-o addopts=--pdbcls=x:y", "-o addopts=--pdbcls=x:y"],
      ["-qo python_files=x.txt", "-o python_files=x.txt"],
      ["--override-ini cache_dir=../x", "--override-ini cache_dir=../x"],
      ["--pdbcls=x:y", "--pdbcls=x:y"],
      ["--cov-report=html:../x", "--cov-report=html:../x"],
      ["--cov-report xml", "--cov-report"],
      ["-p x", "-p"],
      ["@words.txt", "@words.txt"],
    ] as const)
      expect(first("pytest", line), line).toBe(named);
  });

  it("cargo, go test, node --test and git branch", () => {
    expect(first("cargo", "--release -p web -- --nocapture")).toBeNull();
    expect(first("cargo", "--target x86_64-unknown-linux-gnu")).toBeNull();
    expect(first("cargo", "--target ./evil.json")).toBe("--target");
    expect(first("cargo", "--manifest-path=../x")).toBe("--manifest-path=../x");
    expect(first("cargo", "-- --logfile=x")).toBe("--logfile=x");
    expect(first("go test", "-v -run X ./...")).toBeNull();
    expect(first("go test", "-mod=vendor")).toBeNull();
    expect(first("go test", "-mod=mod")).toBe("-mod=mod");
    expect(first("go test", "-exec=./x")).toBe("-exec=./x");
    expect(first("go test", "-coverprofile=x")).toBe("-coverprofile=x");
    expect(first("node --test", "--test --test_only a.js")).toBeNull();
    expect(first("node --test", "--import=./x")).toBe("--import=./x");
    expect(first("node --test", "--experimental_loader=./x")).toBe(
      "--experimental_loader=./x",
    );
    expect(first("node --test", "--inspect-brk")).toBe("--inspect-brk");
    expect(first("git branch", "-vv --sort=refname")).toBeNull();
    expect(first("git branch", "-dq side")).toBe("-dq");
  });

  it("a report, and the words for the tests' own program, are named as such (2026-12-25)", () => {
    for (const [program, option, says] of [
      ["go test", "-coverprofile=c", "writes a file a plain run does not"],
      ["go test", "--cpuprofile", "writes a file a plain run does not"],
      ["go test", "-args", "hands the rest to the tests' own program"],
      ["pytest", "--junitxml=x", "writes a file a plain run does not"],
      ["pytest", "--cov-report=html", "writes a file a plain run does not"],
    ] as const)
      expect(besidesTheRun(program, option), option).toContain(says);
    for (const [program, option] of [
      ["go test", "-exec=./x"],
      ["pytest", "-p"],
      ["npm", "--script-shell=./x"],
    ] as const)
      expect(besidesTheRun(program, option), option).toBeNull();
    // An option nobody knows is named first, wherever it stands.
    expect(first("pytest", "--junitxml=y -p x")).toBe("-p");
    expect(first("go test", "-coverprofile=c -exec=./x")).toBe("-exec=./x");
    // Behind `-args` the words are not go's.
    expect(first("go test", "-args -exec=./x")).toBe("-args");
  });

  it("git branch lists only where no name on the line makes one", () => {
    for (const line of [
      "",
      "-a",
      "-vv",
      "--list feature/*",
      "-l x",
      "--contains HEAD",
      "--merged main",
      "--sort refname",
      "--show-current",
    ])
      expect(branchLists(w(line)), line).toBe(true);
    for (const line of [
      "made",
      "-v made",
      "-a made",
      "--sort=refname made",
      "-D x",
      "--sort=refname -dq side",
      "-m a b",
      "--unset-upstream",
      "--edit-desc",
    ])
      expect(branchLists(w(line)), line).toBe(false);
  });
});
