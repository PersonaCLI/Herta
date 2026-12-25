import { describe, expect, it } from "vitest";
import {
  foldName,
  isCredentialBasename,
  isCredentialPath,
  isSensitiveSegment,
  mayBeShortCredential,
  mayMatchCredential,
} from "./credential-denylist.js";
import { globSegmentMatches } from "./path-safety.js";

describe("mayMatchCredential — a pattern that may stand for one (2026-12-25)", () => {
  const may = (path: string) => mayMatchCredential(path, globSegmentMatches);

  it("in any part of a path, but for what matches everything", () => {
    for (const path of [
      "~/.ss?/config",
      "~/.[s]sh",
      "/home/me/.aw*/x",
      "~/.k*/config",
      "~/.kube/*",
      "~/.config/g?/hosts.yml",
      "~/Library/Key*/a",
      "Lib*/Keychains/a",
      "*_rsa",
      "certs/server.k?y",
      "*.pe?",
    ])
      expect(may(path), path).toBe(true);
    for (const path of [
      "~/.ssh",
      "src/*",
      "*.*",
      "*.p??",
      "*.txt",
      "test-*",
      ".*/x",
      ".*/\\1/p",
      "~/.config/app/*",
      "src/Library/Key*/a",
      // `npm run build -- --header='Accept: */*'`, `wc -l */*`
      "*/*",
      "a\\*b",
      "*b",
      "[test-bio]",
      "",
    ])
      expect(may(path), path).toBe(false);
  });
});

describe("isCredentialBasename", () => {
  it("matches the unified credential basenames (case-insensitive)", () => {
    for (const name of [
      ".env",
      ".ENV",
      ".env.local",
      ".env.production",
      ".netrc",
      ".npmrc",
      ".pgpass",
      ".git-credentials",
      "credentials",
      "id_rsa",
      "id_rsa.pub",
      "id_ed25519",
      "id_ecdsa",
      "id_ecdsa.pub",
      "id_dsa",
      "server.pem",
      "access.key",
      "cert.p12",
      "store.pfx",
      "release.keystore",
      "deepseek-api-key.txt",
    ]) {
      expect(isCredentialBasename(name)).toBe(true);
    }
  });

  it("allows the .env.example template (centralized allow-exception)", () => {
    expect(isCredentialBasename(".env.example")).toBe(false);
    expect(isCredentialBasename(".ENV.EXAMPLE")).toBe(false);
  });

  it("does NOT match ordinary source files that merely contain the words", () => {
    for (const name of [
      "credentials.ts",
      "credentials.json",
      "credentials.service.ts",
      "id_generator.ts",
      "id_map.ts",
      "apiKey.ts",
      "keychain.ts",
      "monkey.ts",
      "readme.md",
      ".environment", // not `.env.`
      "envkey.ts",
    ]) {
      expect(isCredentialBasename(name)).toBe(false);
    }
  });
});

describe("isSensitiveSegment", () => {
  it("matches credential directories, case-insensitive", () => {
    expect(isSensitiveSegment(".ssh")).toBe(true);
    expect(isSensitiveSegment(".SSH")).toBe(true);
    expect(isSensitiveSegment(".aws")).toBe(true);
    expect(isSensitiveSegment(".gnupg")).toBe(true);
    expect(isSensitiveSegment("src")).toBe(false);
    expect(isSensitiveSegment(".sshconfig")).toBe(false);
  });
});

describe("isCredentialPath", () => {
  it("catches a credential basename anywhere in a raw path", () => {
    expect(isCredentialPath("config/id_rsa")).toBe(true);
    expect(isCredentialPath("keys\\server.pem")).toBe(true);
    expect(isCredentialPath("a/b/.npmrc")).toBe(true);
  });

  it("catches a sensitive DIRECTORY segment even when the file is innocent", () => {
    // The `.ssh/config` gap the classifier had — `config` is not a credential
    // basename, but `.ssh` is a sensitive segment.
    expect(isCredentialPath(".ssh/config")).toBe(true);
    expect(isCredentialPath("home/.aws/config")).toBe(true);
    expect(isCredentialPath(".gnupg/secring.gpg")).toBe(true);
  });

  it("a keychain folder counts only where a home or the system keeps it (review 2026-09-23)", () => {
    for (const p of [
      "/Users/bob/Library/Keychains/login.keychain-db",
      "~/Library/Keychains/login.keychain-db",
      "$HOME/Library/Keychains/x",
      "/Library/Keychains/System.keychain",
      "/var/root/Library/Keychains/x",
      "/home/bob/.local/share/keyrings/login.keyring",
      "~/.config/gh/hosts.yml",
      "~/.config/gcloud/legacy_credentials/me@x.com/adc.json",
    ]) {
      expect(isCredentialPath(p), p).toBe(true);
    }
    for (const p of [
      "Sources/Library/Keychains/KeychainStore.swift",
      "~/.config/gh/config.yml",
      "~/.config/gcloud/configurations/config_default",
    ]) {
      expect(isCredentialPath(p), p).toBe(false);
    }
  });

  it("the name a program of Windows opens it by (2026-12-25)", () => {
    // Win32 takes the dots and the blanks off the end of a name.
    for (const p of [
      "a/id_rsa.",
      "a/key.pem ",
      ".env..",
      "a/.env . ",
      "x/.ssh./config",
    ])
      expect(isCredentialPath(p), JSON.stringify(p)).toBe(true);
    for (const p of ["a/env.", "a/server.pem.txt", "a/.env .example"])
      expect(isCredentialPath(p), JSON.stringify(p)).toBe(false);
  });

  it("the short name Windows gives one, in text that nobody looks up (2026-12-25)", () => {
    for (const name of [
      "ENV~1",
      "env~1",
      "ID_ED2~1",
      "ID_RSA~1",
      "SSH~1",
      "NPMRC~1",
      "AWS~2",
      "ENV~1.LOC",
    ])
      expect(mayBeShortCredential(name), name).toBe(true);
    for (const name of ["README~1.MD", "PROGRA~1", "env~x", "~1", ".env"])
      expect(mayBeShortCredential(name), name).toBe(false);
  });

  it("does not flag ordinary paths", () => {
    expect(isCredentialPath("src/main.ts")).toBe(false);
    expect(isCredentialPath("packages/tools/credentials.ts")).toBe(false);
    expect(isCredentialPath(".env.example")).toBe(false);
    expect(isCredentialPath("README.md")).toBe(false);
  });
});

describe("foldName — a name as a case-folding filesystem opens it (Mac findings 2026-10-24, item 5)", () => {
  it("APFS's long s is s: the credential spellings it opens are credentials", () => {
    // `ſ` is U+017F; `toLowerCase()` leaves it as it is.
    expect(foldName(".ſſh")).toBe(".ssh");
    expect(foldName(".SSH")).toBe(".ssh");
    for (const p of ["~/.ſſh/id_rſa", "~/.awſ/credentialſ", ".ſſh/config"]) {
      expect(isCredentialPath(p), p).toBe(true);
    }
    expect(isSensitiveSegment(".ſſh")).toBe(true);
    expect(isCredentialBasename("id_rſa")).toBe(true);
    expect(isCredentialPath("src/ſtats.ts")).toBe(false);
  });
});
