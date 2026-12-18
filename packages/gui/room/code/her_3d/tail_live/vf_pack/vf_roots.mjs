// VF: THE FOLDERS THE ENGINE'S MODULES READ FROM (the bundle's copy: the host must give them).
// The host sets globalThis.VF_ROOTS = { engine, h3, live, s2 } (forward slashes, no slash at the end) before it loads a module.
const g = globalThis.VF_ROOTS;
if (!g || !g.live || !g.h3) throw new Error("VF: the host gave no folders (globalThis.VF_ROOTS)");
export const VF = Object.freeze({ engine: g.engine, h3: g.h3, live: g.live, s2: g.s2, from: "host" });
