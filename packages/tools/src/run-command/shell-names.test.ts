import { describe, expect, it } from "vitest";
import { interpreterName, isShellProgram, shellCall } from "./shell-names.js";

describe("shellCall — what a shell's words make it run (2026-12-24)", () => {
  const command = (...argv: string[]) => shellCall(argv).command;
  const script = (...argv: string[]) => shellCall(argv).script;

  it("finds the text behind -c, whatever stands between", () => {
    for (const argv of [
      ["bash", "-c", "BODY"],
      ["bash", "-lc", "BODY"],
      ["bash", "-cl", "BODY"],
      ["bash", "-c", "-e", "BODY"],
      ["bash", "-c", "--", "BODY"],
      // `-o` takes the next word, and the body stands behind it.
      ["bash", "-o", "pipefail", "-c", "BODY"],
      ["bash", "-eo", "pipefail", "-c", "BODY"],
      ["bash", "+O", "extglob", "-c", "BODY"],
      ["bash", "--norc", "-c", "BODY"],
      // `-norc` is a word of bash's own, and no `-c`.
      ["bash", "-norc", "-c", "BODY"],
      ["bash", "--rcfile", "x", "-c", "BODY"],
      ["zsh", "-oextendedglob", "-c", "BODY"],
      ["fish", "-C", "BODY"],
      ["fish", "--command=BODY"],
      ["fish", "--init-command", "BODY"],
      ["C:\\Program Files\\Git\\bin\\BASH.EXE", "-c", "BODY"],
    ])
      expect(command(...argv), argv.join(" ")).toBe("BODY");
  });

  it("finds the file it runs, and knows a shell that reads its input", () => {
    expect(script("bash", "x.sh", "a")).toBe("x.sh");
    expect(script("bash", "-e", "x.sh")).toBe("x.sh");
    expect(script("bash", "-norc", "x.sh")).toBe("x.sh");
    expect(script("bash", "--", "-x.sh")).toBe("-x.sh");
    expect(script("bash", "--posix", "x.sh")).toBe("x.sh");
    for (const argv of [["bash"], ["bash", "-s", "a"], ["bash", "-"]])
      expect(shellCall(argv), argv.join(" ")).toEqual({
        command: null,
        script: null,
        input: null,
      });
  });

  it("finds the string put on its input", () => {
    expect(shellCall(["bash", "<<<", "BODY"])).toEqual({
      command: null,
      script: null,
      input: "BODY",
    });
    expect(shellCall(["bash", "-s", "<<<", "BODY", "a"]).input).toBe("BODY");
    expect(shellCall(["bash", "<<<"]).input).toBeNull();
  });
});

describe("the names of the shells", () => {
  it("are read without their folder, version and .exe", () => {
    for (const name of ["sh", "BASH.EXE", "/bin/zsh", "bash-5.2", "fish"])
      expect(isShellProgram(name), name).toBe(true);
    for (const name of ["node", "bashful", "sshd", ""])
      expect(isShellProgram(name), name).toBe(false);
    expect(interpreterName("C:\\Windows\\System32\\cmd.exe")).toBe("cmd");
  });
});
