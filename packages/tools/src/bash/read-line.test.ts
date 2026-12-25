// biome-ignore-all lint/suspicious/noTemplateCurlyInString: bash's own ${…}, in the lines under test
import { describe, expect, it } from "vitest";
import {
  commandsOf,
  decodeAnsiC,
  inputOf,
  landsAsWritten,
  piecesOf,
  type ReadCommand,
  readEvaluated,
  readShell,
  type ShellNode,
  shellText,
  stripShellComments,
} from "./read-line.js";

/** The reader against bash's own rules (ADR 0040 amendment 2026-12-24). A
 *  generator compared about 100 000 lines with what bash 5.3 ran; these are
 *  the ones worth keeping by hand. */

const said = (c: ReadCommand): string =>
  c.words.map((w) => w.text).join(" ") || `[${c.text}]`;

/** The tree on one line: `(a && b)`, `sub(a ; b)`, `{a}+> out`. */
function shape(n: ShellNode | null): string {
  if (n === null) return "-";
  const tail = "tail" in n && n.tail?.redirects.length ? `+${n.tail.text}` : "";
  switch (n.kind) {
    case "command":
      return said(n.command);
    case "seq":
      return n.items.map(shape).join(" ; ");
    case "and":
      return `(${shape(n.left)} && ${shape(n.right)})`;
    case "or":
      return `(${shape(n.left)} || ${shape(n.right)})`;
    case "pipe":
      return `(${n.stages.map(shape).join(" | ")})`;
    case "not":
      return `!${shape(n.body)}`;
    case "background":
      return `${shape(n.body)} &`;
    case "group":
      return `{${shape(n.body)}}${tail}`;
    case "subshell":
      return `sub(${shape(n.body)})${tail}`;
    case "if": {
      const arms = n.arms.map((a) => `${shape(a.when)} ? ${shape(a.then)}`);
      return `if(${[...arms, shape(n.otherwise)].join(" : ")})${tail}`;
    }
    case "while":
    case "until":
      return `${n.kind}(${shape(n.when)} ? ${shape(n.body)})${tail}`;
    case "for":
      return `for(${n.head.text} ? ${shape(n.body)})${tail}`;
    case "case": {
      const arms = n.arms.map((a) => shape(a.body) + (a.falls ? "&" : ""));
      return `case(${n.head.text} ? ${arms.join(" ;; ")})${tail}`;
    }
    case "function":
      return `fn ${n.name}(${shape(n.body)})`;
    case "coproc":
      return `coproc(${shape(n.body)})`;
  }
}

const read = (line: string): string => {
  const r = readShell(line);
  expect(r.unread, line).toBeNull();
  return shape(r.root);
};
/** Every command of the line, what its substitutions run included. */
const all = (line: string): string[] =>
  commandsOf(readShell(line).root).map(said);
const only = (line: string): ReadCommand => {
  const [c, ...more] = commandsOf(readShell(line).root);
  expect(more, line).toEqual([]);
  return c as ReadCommand;
};

describe("readShell — a quote opens and closes where bash says", () => {
  it("nothing hides the next command (each of these did, 2026-12-24)", () => {
    for (const [line, expected] of [
      ["echo ok # don't\ncmd a", "echo ok ; cmd a"],
      ['echo "a\\\\" ; cmd ; "b"', "echo 'a\\' ; cmd ; b"],
      ['cat <<E"O"F\nx\nEOF\ncmd', "cat ; cmd"],
      ["cat <<EOF\na\nEO\\\nF\ncmd", "cat ; cmd"],
      ["cat <<-EOF\n\ta\n\tEOF\ncmd", "cat ; cmd"],
      ["cat <<A <<B\n1\nA\n2\nB\ncmd", "cat ; cmd"],
      ["echo a#b c #d", "echo a#b c"],
      ["echo $#; cmd", "echo $# ; cmd"],
    ] as const)
      expect(read(line), line).toBe(expected);
  });

  it("a substitution's commands are commands of the line", () => {
    for (const [line, expected] of [
      ['echo "$(echo ")" ; cmd)"', ['echo "__SUBST__"', "echo ')'", "cmd"]],
      ["echo $(echo ')' ; cmd)", ["echo __SUBST__", "echo ')'", "cmd"]],
      ["echo `a \\`b\\``", ["echo __SUBST__", "a __SUBST__", "b"]],
      ["cat <<EOF\n$(x) `y`\nEOF", ["cat", "x", "y"]],
      ["cat <<'EOF'\n$(x)\nEOF", ["cat"]],
      ["echo <(a) >(b)", ["echo __SUBST__ __SUBST__", "a", "b"]],
      ["echo ${ x; }", ["echo __SUBST__", "x"]],
      ["echo $((1 + $(x)))", ["echo __SUBST_NUM__", "x"]],
      ["a=(1 $(x))", ["[a='(…)']", "x"]],
      ["[[ -n $(x) ]]", ["'[[' -n __SUBST__ ]]", "x"]],
      ["case $(x) in a) b;; esac", ["case __SUBST__ in a", "x", "b"]],
    ] as const)
      expect(all(line), line).toEqual(expected);
    // Of a quoted one inside `${…}` bash decides while it runs.
    expect(all("echo ${y:-$(z)}")).toContain("z");
  });

  // Measured on bash 5.3.9 in 61 places (2026-12-25). Right between double
  // quotes that count, `\"` in backquotes loses its backslash; elsewhere it
  // keeps it. Whether `cmd` runs hangs on that alone.
  it("a backquoted command is read with the backslashes bash leaves it", () => {
    const kept = '`a \\" ; cmd ; a \\"`';
    const lost = '`a "1\\" ; cmd ; a \\"1"`';
    const places: ReadonlyArray<
      readonly [(w: string) => string, bare: string, quoted: string]
    > = [
      [(w) => `echo ${w}`, kept, lost],
      [(w) => `echo x=${w}`, kept, lost],
      [(w) => `cat <<< ${w}`, kept, lost],
      [(w) => `case ${w} in a) ;; esac`, kept, lost],
      [(w) => `[[ a == @(${w}) ]]`, kept, lost],
      [(w) => `echo $((1+${w}))`, kept, lost],
      [(w) => `echo "$((1+${w}))"`, kept, lost],
      [(w) => `((1+${w}))`, kept, lost],
      [(w) => `for ((;${w};)); do b; done`, kept, lost],
      [(w) => `echo $[1+${w}]`, kept, lost],
      // Neither quote counts in these.
      [(w) => `echo "\${x:-${w}}"`, kept, kept],
      [(w) => `echo "\${x+${w}}"`, kept, kept],
      [(w) => `cat <<E\n${w}\nE`, kept, kept],
      [(w) => `cat <<E\n\${x:-${w}}\nE`, kept, kept],
    ];
    const runs = (line: string): boolean => {
      expect(readShell(line).unread, line).toBeNull();
      return all(line).includes("cmd");
    };
    for (const [place, bare, quoted] of places) {
      for (const command of [kept, lost]) {
        expect(runs(place(command)), place(command)).toBe(command === bare);
        const inQuotes = place(`"${command}"`);
        expect(runs(inQuotes), inQuotes).toBe(command === quoted);
      }
    }
    // What a version of bash decides, or a place inside a place, is unread.
    for (const line of [
      `echo \${x:-"${lost}"}`,
      `echo "\${x#"${lost}"}"`,
      `echo "\${x/a/"${lost}"}"`,
      `echo "\${x^"${kept}"}"`,
      `echo "\${x:?"${lost}"}"`,
      `echo \${x["${lost}"]}`,
      `echo \${x:"${lost}"}`,
      `x["${lost}"]=1`,
      `echo "\${x:'"'${lost}'"'}"`,
    ])
      expect(readShell(line).unread, line).toMatch(/is not plain/);
  });

  it("a word says what the program gets", () => {
    const words = (line: string) =>
      only(line).words.map((w) => w.literal ?? `?${w.text}`);
    expect(words("ec\\ho 'a'\"b\"$'c\\x41' a\\\nb")).toEqual([
      "echo",
      "abcA",
      "ab",
    ]);
    expect(words("$'\\x65cho' $x \"$y\"")).toEqual(["echo", "?$x", '?"$y"']);
    const flags = (line: string) => {
      const { plain, glob, brace } = only(line).words[1] as {
        plain: boolean;
        glob: boolean;
        brace: boolean;
      };
      return { plain, glob, brace };
    };
    expect(flags("a b")).toEqual({ plain: true, glob: false, brace: false });
    expect(flags("a 'b'")).toMatchObject({ plain: false });
    expect(flags("a *.ts")).toMatchObject({ glob: true });
    expect(flags("a '*.ts'")).toMatchObject({ glob: false });
    expect(flags("a @(b|c)")).toMatchObject({ glob: true, brace: false });
    expect(flags("a @(.b|c)")).toMatchObject({ glob: true, brace: true });
    expect(flags("a {b,c}")).toMatchObject({ brace: true });
    expect(flags("a '{b,c}'")).toMatchObject({ brace: false });
  });

  // What bash 5.3.9 lists for each of these where `.env` stands, and more.
  it("an extended pattern that fits hidden names says so (2026-12-25)", () => {
    const text = (word: string) => only(`cat ${word}`).words[1]?.text;
    for (const word of [
      "@(.env)",
      "@(a|.env)",
      "@(\\.env)",
      "@('.env')",
      '@("."env)',
      "@($x)",
      "@(@(.)env)",
      "+(.)env",
    ])
      expect(text(word), word).toMatch(
        /^\{\*,\.\*\}(?:env)?(?:\{\*,\.\*\}'')?$/,
      );
    for (const word of ["?(a).env", "*(a).env", "*(a)'.env'", "@(|a).env"])
      expect(text(word), word).toMatch(/^\{\*,\.\*\}/);
    // Beside another one, inside another one, over the rest of its name. Read
    // as `*` in `*` or `*.env` each was a pattern no hidden name fits.
    for (const word of [
      "*(x)@(.env)",
      "?(x)*(y).env",
      "?(x)*(y)@(.env)",
      "@(?(x).env)",
      "@(x|+(.)env)",
      "?(!(x)).env",
      "?(x)?(.)env",
    ]) {
      expect(text(word), word).toBe("{*,.*}");
      expect(text(`src/${word}/a`), word).toBe("src/{*,.*}/a");
    }
    // Beside braces that make several words nobody says which: the word keeps
    // them, and no check reads through them.
    for (const word of ["*(x){.env,}", "{x,}@(.env)", "*(x){.env,y}"]) {
      const last = only(`cat ${word}`).words[1];
      expect(last, word).toMatchObject({ glob: true, brace: true });
      expect(last?.text, word).toMatch(/''$/);
    }
    // Behind `*!(…)` bash passes over the rest of a name: this lists `.env`.
    expect(text(".env*!(a)b")).toBe(".env**");
    expect(text("src/x*!(a)b/c")).toBe("src/x**/c");
    for (const [word, plain] of [
      ["@(a|b).ts", "*.ts"],
      ["src/!(*.test).ts", "src/*.ts"],
      ["!(keep)", "*"],
      ["!(.x)", "*"],
      ["!(x|.y)", "*"],
      ["+([a-z]).ts", "*.ts"],
      ["*(a)b", "*b"],
      ["@(a.b)", "*"],
    ] as const)
      expect(text(word), word).toBe(plain);
  });

  it("assignments and redirections are no words", () => {
    const c = only("a=1 b+=2 c[0]=3 cmd x=4 2>&1 >f 2>>g <h <<<i >|k 4>&-");
    expect(said(c)).toBe("cmd x=4");
    expect(c.assigns).toEqual([
      { name: "a", whole: true },
      { name: "b", whole: false },
      { name: "c", whole: false },
    ]);
    expect(
      c.redirects.map((r) => [r.kind, r.fd, r.op, r.target?.text ?? null]),
    ).toEqual([
      ["dup", "2", ">&", "1"],
      ["out", null, ">", "f"],
      ["out", "2", ">>", "g"],
      ["in", null, "<", "h"],
      ["string", null, "<<<", "i"],
      ["out", null, ">|", "k"],
      ["dup", "4", ">&", "-"],
    ]);
    expect(only("{fd}>f cmd").redirects[0]).toMatchObject({
      kind: "out",
      name: "fd",
    });
  });
});

describe("piecesOf — a command's own text, cut into words again", () => {
  it("a parameter is no pattern (`npm test; echo $?` asked, 2026-12-24)", () => {
    const globs = (text: string) => piecesOf(text).words.map((w) => w.glob);
    expect(globs("$? $* $?x $@ $#")).toEqual([
      false,
      false,
      false,
      false,
      false,
    ]);
    // `$$` is the shell's number, and a pattern may stand behind it.
    expect(globs("$$? $$* $?? a? *b [c] \\$?")).toEqual(Array(7).fill(true));
    expect(globs("'a?' \"*\" \\*")).toEqual([false, false, false]);
  });

  it("the canonical text says what the line said", () => {
    for (const line of [
      "echo 'a b' \"c $d\" e\\ f $'g\\th' {i,j}",
      "x=1 y='2 3' cmd > 'o p' 2>&1 < q",
      "echo '' \"\" ''a",
    ]) {
      const command = only(line);
      const { words, assignments, redirects } = piecesOf(command.text);
      expect(command.words.length, line).toBeLessThanOrEqual(words.length);
      expect(
        piecesOf(line).words.map((w) => w.text),
        line,
      ).toEqual(words.map((w) => w.text));
      expect(
        assignments.map((a) => a.key),
        line,
      ).toEqual(command.assigns.map((a) => a.name));
      expect(redirects.length, line).toBe(
        command.redirects.filter((r) => r.kind === "in" || r.kind === "out")
          .length,
      );
    }
  });
});

describe("readShell — what runs after which, and in which shell", () => {
  it("reads every compound form", () => {
    for (const [line, expected] of [
      ["a && b || c ; d & e | f |& g", "((a && b) || c) ; d & ; (e | f | g)"],
      ["! a | b", "!(a | b)"],
      ["! ! b", "!!b"],
      ["time -p a", "a"],
      ["( a ; b ) > out ; { c ; } 2>x", "sub(a ; b)+> out ; {c}+2> x"],
      [
        "if a; then b; elif c; then d; else e; fi > out",
        "if(a ? b : c ? d : e)+> out",
      ],
      ["if a; then b; fi", "if(a ? b : -)"],
      ["while a; do b; done < in", "while(a ? b)+< in"],
      ["until a\ndo b\ndone", "until(a ? b)"],
      ["for f in a b; do c $f; done", "for(for f in a b ? c $f)"],
      ["for f; { a; }", "for(for f ? a)"],
      [
        "case $x in a|b) c ;; *) d ;& e) f ;;& esac",
        "case(case $x in a b * e ? c ;; d& ;; f&)",
      ],
      ["f() { a; }; function g { b; }", "fn f({a}) ; fn g({b})"],
      ["h() ( c )", "fn h(sub(c))"],
      ["coproc a; coproc N { b; }", "coproc(a) ; coproc({b})"],
      ["[[ $a == b* && ! -f c ]] && d", "('[[' $a == b* '&&' ! -f c ]] && d)"],
      ["a |\n\n b &&\n c", "((a | b) && c)"],
      ["", "-"],
      ["# only a comment", "-"],
    ] as const)
      expect(read(line), line).toBe(expected);
  });

  it("notes an expression bash evaluates, a prompt, an indirection", () => {
    const notes = (line: string) => [...only(line).notes].sort();
    expect(notes("echo $((1 + 2))")).toEqual([]);
    expect(notes("echo $((x + 1))")).toEqual(["arithmetic"]);
    expect(notes("echo ${a[i]}")).toEqual(["arithmetic"]);
    expect(notes("echo ${x:n}")).toEqual(["arithmetic"]);
    expect(notes("echo ${x@P}")).toEqual(["prompt"]);
    expect(notes("echo ${!x}")).toEqual(["indirect"]);
    expect(notes("echo ${x}")).toEqual([]);
    expect(only("echo $((x + 1))").arithmetic).toEqual(["x + 1"]);
  });
});

describe("readShell — text it cannot follow is unread, never guessed", () => {
  it("text that ends inside something is unfinished", () => {
    for (const line of [
      'echo "a',
      "echo 'a",
      "echo $(a",
      "echo `a",
      "echo ${a",
      "echo $((1",
      "a=(1",
      "cat <<EOF\na",
      "if a; then b",
      "{ a",
      "( a",
      "case a in b) c",
      "[[ a &&",
      "a &&",
      "a |",
    ]) {
      const r = readShell(line);
      expect(r.unread, line).not.toBeNull();
      expect(r.unfinished, line).toBe(true);
    }
  });

  it("text bash refuses is unread, and what stood in front is kept", () => {
    for (const line of [
      "echo a)",
      "a ;; b",
      "a & && b",
      "a | ; b",
      "; a",
      "fi",
      "a; }",
      "{echo x;}",
      "(a) b",
      "f() echo x",
      "while a; done",
      "if; then a; fi",
    ]) {
      const r = readShell(line);
      expect(r.unread, line).not.toBeNull();
      expect(r.unfinished, line).toBe(false);
    }
    // A blocked command there is still found.
    expect(all("first a; second )")).toEqual(["first a", "second"]);
  });

  // bash writes out `$'…'` when it takes the line in, and reads the result
  // again wherever its quotes hold nothing back.
  it("an escape that writes what bash then reads is unread", () => {
    for (const line of [
      "echo \"${x:-$'\\x60cmd\\x60'}\"",
      "echo \"${x:-$'\\140cmd\\140'}\"",
      "echo \"${x:+$'\\x24(cmd)'}\"",
      "echo \"${x:=$'\\x24'(cmd)}\"",
      "echo \"${x:?$'\\x24(cmd)'}\"",
      "echo $((1+$'\\x60cmd\\x60'))",
      "echo $((1+$'a\\'$(cmd)\\'b'))",
      "echo $[1+$'\\x60cmd\\x60']",
      "((1+$'\\x60cmd\\x60'))",
      "echo ${x[$'\\x60cmd\\x60']}",
      "echo ${x:$'\\x60cmd\\x60'}",
      "x[$'\\x60cmd\\x60']=1",
      "x=([\\`cmd\\`]=1)",
      // The operator itself.
      "echo \"${x$'@P'}\"",
      "echo \"${x$'\\x40P'}\"",
      "echo \"${x@$'P'}\"",
      "echo \"${x$':'y}\"",
      "echo \"${x$'[y]'}\"",
      "echo \"${$'!'x}\"",
      "echo \"${$'\\x21x'}\"",
    ])
      expect(readShell(line).unread, line).not.toBeNull();
    for (const line of [
      "echo \"${x//$'\\n'/ }\"",
      "echo \"${x%$'\\r'}\" ${y##*$'\\t'}",
      "echo \"${x:-$'a\\tb'}\" \"${IFS:-$' \\t\\n'}\"",
      "echo $'\\x60cmd\\x60' \"$'\\x60cmd\\x60'\"",
    ]) {
      expect(readShell(line).unread, line).toBeNull();
      expect(all(line), line).toHaveLength(1);
    }
  });

  // Which characters lose theirs was measured for all of ASCII, in 16 shapes.
  it("a backslash that bash loses on the way is unread", () => {
    for (const line of [
      'a "$(b $(x=(\\)); c) #$(")cmd"\n)"',
      "a $(x=(b\\'c); cmd)",
      "a $(b $(declare -a x=(1 \\; cmd)))",
      "cat <(x+=(\\`cmd\\`))",
    ])
      expect(readShell(line).unread, line).toMatch(/list inside a subst/);
    for (const line of [
      "x=(\\) a\\;b c\\'d)",
      "a $(x=(My\\ File.txt \\$HOME \\*); b)",
      "a $(x=(')' \"a;b\" $'\\''); b)",
      "a $(b \\) \\; c\\'d)",
    ])
      expect(readShell(line).unread, line).toBeNull();
  });

  // It takes the double quotes off first, and `$$` for one afterwards.
  it("`$$` before a bracket in double quotes is unread", () => {
    for (const line of [
      'echo "$${x"\'$(cmd)\'"}"',
      'echo "$$(x"\'$(cmd)\'")"',
      'echo "a$$$${x`b`}"',
      'cat <<< "$$[x]"',
    ])
      expect(readShell(line).unread, line).toMatch(/before a bracket/);
    for (const line of ['echo "$$" "a$$b" $${x}', 'echo "$$/${x}"'])
      expect(readShell(line).unread, line).toBeNull();
  });

  it("never throws, however deep or long", () => {
    const deep = `echo ${"$(".repeat(5000)}a${")".repeat(5000)}`;
    expect(readShell(deep).unread).toBe("it nests too deep");
    const chain = (n: number) => Array(n).fill("ls").join(" && ");
    expect(readShell(chain(200)).unread).toBeNull();
    for (const line of [chain(400), `${"! ".repeat(400)}ls`])
      expect(readShell(line).unread).toBe("it nests too deep");
    expect(readShell("(".repeat(20_000)).unread).not.toBeNull();
    expect(readShell(`echo ${"a ".repeat(40_000)}`).unread).toBeNull();
    // Each unclosed `${` was read again from the one before it.
    const started = performance.now();
    readShell(`echo ${'"${a:-'.repeat(4000)}`);
    readShell("`".repeat(20_001));
    // Each level is read three ways.
    readShell(`echo ${'${a:-"'.repeat(40)}$(b)${'"}'.repeat(40)}`);
    expect(performance.now() - started).toBeLessThan(5000);
    const nested = `echo ${"${a:-".repeat(40)}$(b)${"}".repeat(40)}`;
    expect(readShell(nested).unread).toBeNull();
  });

  it("macOS's bash 3.2 ends a substitution by its brackets alone", () => {
    const legacy = (line: string) => readShell(line, { legacy: true }).unread;
    for (const line of [
      "echo $(a # don't\n)",
      "echo $(case x in x) y;; esac)",
      "echo $(cat <<'E'\n)\nE\n)",
    ]) {
      expect(readShell(line).unread, line).toBeNull();
      expect(legacy(line), line).toMatch(/ends this substitution elsewhere/);
    }
    for (const line of ["echo $(a)", "echo $(echo ')')", "echo $(a # b\n)"])
      expect(legacy(line), line).toBeNull();
  });

  // A Mac runs its own 3.2, or the bash its user put on PATH: what the two
  // read differently is known of neither (2026-12-25).
  it("on a Mac a word that the versions read differently is nobody's", () => {
    for (const [line, why] of [
      ["cat {a}<notes.txt", /takes a redirection's name for a word/],
      ["exec {fd}>out.txt", /takes a redirection's name for a word/],
      ["cat x{01..03}", /makes other words of these braces/],
      ["cat x{1..5..2}", /makes other words of these braces/],
    ] as const) {
      expect(readShell(line).unread, line).toBeNull();
      expect(readShell(line, { legacy: true }).unread, line).toMatch(why);
    }
    for (const line of ["cat 2<notes.txt", "cat {a} <notes.txt", "ls {1..3}"])
      expect(readShell(line, { legacy: true }).unread, line).toBeNull();
    const word = (line: string, legacy: boolean) =>
      commandsOf(readShell(line, { legacy }).root)[0]?.words[1]?.literal;
    expect(word("cat $'\\u0061'", false)).toBe("a");
    expect(word("cat $'\\u0061'", true)).toBeNull();
    expect(word("cat $'\\x61'", true)).toBe("a");
  });

  it("on a Mac it says which text a bash 3.2 may take for a mistake", () => {
    for (const line of [
      "ls |& cat",
      "ls &>> log.txt",
      "case a in a) ls ;& b) ls ;; esac",
      "case a in a) ls ;;& b) ls ;; esac",
      "coproc cat",
      "[[ -v x ]] && ls",
      "echo $(ls |& cat)",
    ]) {
      expect(readShell(line, { legacy: true }).newer, line).toBe(true);
      expect(readShell(line).newer, line).toBe(false);
    }
    for (const line of [
      "ls 2>&1 | cat",
      "ls &> log.txt",
      "case a in a) ls;; esac",
      "echo '|&' \"&>>\"",
      "[ -n x ]",
    ])
      expect(readShell(line, { legacy: true }).newer, line).toBe(false);
  });
});

describe("the smaller readers", () => {
  it("shellText drops what never reaches the shell", () => {
    expect(shellText("a\0b")).toBe("ab");
    expect(shellText("a\r\nb")).toBe(
      process.platform === "win32" ? "a\nb" : "a\r\nb",
    );
  });

  it("shellText writes half a character as the pipe does", () => {
    expect(shellText("a\ud800b\udc01c")).toBe("a\ufffdb\ufffdc");
    expect(shellText("\u{1f600}")).toBe("\u{1f600}");
  });

  it("decodeAnsiC reads every escape of $'…'", () => {
    for (const [text, expected] of [
      ["a\\tb\\n", "a\tb\n"],
      ["\\x41\\101\\u0041\\U00000041", "AAAA"],
      ["\\'\\\"\\\\\\?", "'\"\\?"],
      ["\\e\\cA", "\x1b\x01"],
      ["\\cz\\c[\\c\\\\\\c?", "\x1a\x1b\x1c\x7f"],
      ["\\q", "\\q"],
    ] as const)
      expect(decodeAnsiC(text), text).toEqual({ text: expected, sure: true });
  });

  it("decodeAnsiC says when the characters hang on the machine", () => {
    for (const text of [
      "\\u00e9",
      "\\U1F600",
      "\\U110000",
      "\\xe9",
      "\\c\u00e9",
    ])
      expect(decodeAnsiC(text).sure, text).toBe(false);
    // To a bash 3.2 these are other characters.
    for (const text of ["\\u0061", "\\U00000061", "\\c\\\\", "\\c?"]) {
      expect(decodeAnsiC(text).sure, text).toBe(true);
      expect(decodeAnsiC(text, true).sure, text).toBe(false);
    }
    for (const text of ["\\x61", "\\141", '\\"', "\\?", "\\E", "\\cA"])
      expect(decodeAnsiC(text, true).sure, text).toBe(true);
  });

  it("a closing word that is not plain characters leaves the line unread", () => {
    const read = (word: string) =>
      readShell(`cat <<${word}\nhi\n${word}`).unread;
    for (const word of [
      "$'\\cz'",
      "$'\\u0045OF'",
      "$'\\U0001F600'",
      "'\x01'",
      "'\x7f'",
      '"\x7fE"',
    ])
      expect(read(word), JSON.stringify(word)).toMatch(/closing word/);
    expect(readShell("cat <<$'EOF'\nhi\nEOF").unread).toBeNull();
    expect(readShell("cat <<'结束'\nhi\n结束").unread).toBeNull();
  });

  it("inputOf is the last thing put on the input", () => {
    const input = (line: string) => inputOf(only(line))?.kind ?? null;
    expect(input("a")).toBeNull();
    expect(input("a < b")).toBe("in");
    expect(input("a < b <<< c")).toBe("string");
    expect(input("a <<< c 0< b")).toBe("in");
    expect(input("a 3< b")).toBeNull();
    expect(input("a > b")).toBeNull();
  });

  it("landsAsWritten: a body with nothing left to expand", () => {
    const lands = (line: string) => {
      const doc = only(line).redirects[0]?.heredoc;
      return doc ? landsAsWritten(doc) : null;
    };
    expect(lands("cat <<EOF\nplain\nEOF")).toBe(true);
    expect(lands("cat <<EOF\n$x\nEOF")).toBe(false);
    expect(lands("cat <<EOF\na\\b\nEOF")).toBe(false);
    expect(lands("cat <<'EOF'\n$x `y`\nEOF")).toBe(true);
  });

  it("a comment inside a substitution goes as well", () => {
    expect(stripShellComments("echo $(a # b\n) # c")).toBe("echo $(a\n)");
    expect(stripShellComments("echo '# a' \"# b\" # c")).toBe(
      "echo '# a' \"# b\"",
    );
  });

  it("readEvaluated reads an operand bash evaluates on its own", () => {
    // `unset 'a[$(cmd)]'` runs the command in the text it is given.
    const runs = (text: string) =>
      readEvaluated(text)?.runs.flatMap((r) => commandsOf(r.body).map(said));
    expect(runs("a[$(cmd)]")).toEqual(["cmd"]);
    expect(runs("a[1]")).toEqual([]);
    expect(runs("a[$(cmd")).toBeUndefined();
  });
});
