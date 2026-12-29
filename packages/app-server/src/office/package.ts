import { localName, walkXml, xmlAttr } from "./xml.js";
import { hasPart, partText, type ZipArchive } from "./zip.js";

/**
 * How an Office file's parts point at each other (ADR 0038 amendment
 * 2026-12-29). A part is found through its relationships, never by a name
 * learned from one writer: Word on the web calls the body `document2.xml`.
 */
export interface Relationship {
  /** The last word of the type: `worksheet`, `notesSlide`, `numbering`. */
  readonly type: string;
  /** The part's path in the package. Of an external target, its address. */
  readonly target: string;
  readonly external: boolean;
}

/** No list of relationships is this long; a crafted one is not read. */
const MAX_RELS_BYTES = 16 * 1024 * 1024;

function folderOf(part: string): string {
  const slash = part.lastIndexOf("/");
  return slash < 0 ? "" : part.slice(0, slash);
}

function resolveTarget(part: string, target: string): string {
  const out = target.startsWith("/")
    ? []
    : folderOf(part).split("/").filter(Boolean);
  for (const step of target.split("/")) {
    if (step === "" || step === ".") continue;
    if (step === "..") out.pop();
    else out.push(step);
  }
  return out.join("/");
}

/** A part's relationships by id; the package's own with `part` empty. */
export function relationshipsOf(
  zip: ZipArchive,
  part: string,
): ReadonlyMap<string, Relationship> {
  const folder = folderOf(part);
  const name = part.slice(folder.length === 0 ? 0 : folder.length + 1);
  const rels = new Map<string, Relationship>();
  const xml = partText(
    zip,
    `${folder.length === 0 ? "" : `${folder}/`}_rels/${name}.rels`,
    MAX_RELS_BYTES,
  );
  if (xml === null) return rels;
  walkXml(xml, {
    open(tag, attrs) {
      if (localName(tag) !== "Relationship") return;
      const id = xmlAttr(attrs, "Id");
      const target = xmlAttr(attrs, "Target");
      if (id === undefined || target === undefined) return;
      const type = xmlAttr(attrs, "Type") ?? "";
      const external = xmlAttr(attrs, "TargetMode") === "External";
      rels.set(id, {
        type: type.slice(type.lastIndexOf("/") + 1),
        target: external ? target : resolveTarget(part, target),
        external,
      });
    },
    close() {},
    text() {},
  });
  return rels;
}

/** The part of the given type among some relationships, or null. */
export function targetOfType(
  rels: ReadonlyMap<string, Relationship>,
  type: string,
): string | null {
  for (const rel of rels.values()) {
    if (rel.type === type && !rel.external) return rel.target;
  }
  return null;
}

/** The part a package is about, or null when it is not there. `usual` is
 *  where every writer but a few puts it. */
export function mainPartOf(zip: ZipArchive, usual: string): string | null {
  if (hasPart(zip, usual)) return usual;
  const named = targetOfType(relationshipsOf(zip, ""), "officeDocument");
  if (named === null || !hasPart(zip, named)) return null;
  return folderOf(named) === folderOf(usual) ? named : null;
}
