// Contrôle du catalogue de textes (src/i18n/fr/*.ts) : `node scripts/i18n-check.mjs`.
//
// - chaque clé est préfixée par le nom de son fichier (`sidebar.…` dans sidebar.ts) ;
// - aucune clé en double ;
// - chaque clé est utilisée quelque part dans src/ (hors catalogue), sauf celles construites
//   à l'exécution : `error.*` (erreurs codées du backend) et `slash.builtin.*` (commandes) ;
// - chaque texte se lit (accolades équilibrées) ;
// - chaque langue livrée avec l'app (src/i18n/<code>/, par exemple en/) a les mêmes fichiers
//   et exactement les mêmes clés que le français, et chaque texte y garde les variables du
//   texte français.
// Les clés utilisées mais absentes sont déjà signalées par TypeScript (`t()` n'accepte que
// les clés du catalogue).

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, basename } from "node:path";

const root = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const catalogDir = join(root, "src", "i18n", "fr");
const DYNAMIC = [/^error\./, /^slash\.builtin\./];
const PREFIX_OF = { errors: "error." };
/** Langues livrées avec l'app en plus du français (dossiers de src/i18n/). */
const BUILT_IN = ["en"];

const problems = [];
const ENTRY = /^\s*"([^"]+)":\s*(".*"|`[\s\S]*?`),?\s*$/gm;

/** Clés d'un dossier de catalogue : clé → { file, value } (problèmes de forme signalés). */
function readCatalog(dir, label) {
  const out = new Map();
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".ts"))) {
    const mod = basename(file, ".ts");
    const prefix = PREFIX_OF[mod] ?? mod + ".";
    const text = readFileSync(join(dir, file), "utf8");
    for (const m of text.matchAll(ENTRY)) {
      const [, key, raw] = m;
      if (!key.startsWith(prefix)) problems.push(`${label}/${file} : clé « ${key} » sans le préfixe « ${prefix} »`);
      if (out.has(key)) problems.push(`${label} : clé en double « ${key} » (${out.get(key).file} et ${file})`);
      const value = raw.startsWith('"') ? JSON.parse(raw) : raw.slice(1, -1);
      out.set(key, { file, value });
      let depth = 0;
      for (const c of value) {
        if (c === "{") depth++;
        else if (c === "}" && --depth < 0) break;
      }
      if (depth !== 0) problems.push(`${label}/${file} : accolades déséquilibrées dans « ${key} »`);
    }
  }
  return out;
}

/** Variables d'un texte (même règle que `variablesOf` dans src/i18n/index.ts). */
function variablesOf(pattern, names = new Set()) {
  const matching = (s, start) => {
    let depth = 0;
    for (let i = start; i < s.length; i++) {
      if (s[i] === "{") depth++;
      else if (s[i] === "}" && --depth === 0) return i;
    }
    return s.length;
  };
  let i = 0;
  while (i < pattern.length) {
    const c = pattern[i];
    if (c === "'" && (pattern[i + 1] === "{" || pattern[i + 1] === "}") && pattern[i + 2] === "'") i += 3;
    else if (c === "{") {
      const end = matching(pattern, i);
      const body = pattern.slice(i + 1, end);
      const comma = body.indexOf(",");
      if (comma < 0) names.add(body.trim());
      else {
        names.add(body.slice(0, comma).trim());
        const rest = body.slice(comma + 1);
        const comma2 = rest.indexOf(",");
        // Branches `one {…} other {…}` : leur texte peut contenir des variables.
        let opts = comma2 < 0 ? "" : rest.slice(comma2 + 1);
        let j = 0;
        while ((j = opts.indexOf("{")) >= 0) {
          const e = matching(opts, j);
          variablesOf(opts.slice(j + 1, e), names);
          opts = opts.slice(e + 1);
        }
      }
      i = end + 1;
    } else i++;
  }
  return names;
}

const keys = readCatalog(catalogDir, "fr");

for (const code of BUILT_IN) {
  const dir = join(root, "src", "i18n", code);
  const frFiles = readdirSync(catalogDir).filter((f) => f.endsWith(".ts")).sort();
  const files = readdirSync(dir).filter((f) => f.endsWith(".ts")).sort();
  for (const f of frFiles) if (!files.includes(f)) problems.push(`${code} : fichier manquant ${f}`);
  for (const f of files) if (!frFiles.includes(f)) problems.push(`${code} : fichier ${f} absent du français`);
  const other = readCatalog(dir, code);
  for (const [key, { file }] of keys) {
    const tr = other.get(key);
    if (!tr) {
      problems.push(`${code} : clé manquante « ${key} » (${file})`);
      continue;
    }
    if (tr.file !== file) problems.push(`${code} : clé « ${key} » dans ${tr.file} au lieu de ${file}`);
    const a = [...variablesOf(keys.get(key).value)].sort().join(", ");
    const b = [...variablesOf(tr.value)].sort().join(", ");
    if (a !== b) problems.push(`${code} : variables différentes du français dans « ${key} » (${b || "aucune"} au lieu de ${a || "aucune"})`);
  }
  for (const key of other.keys()) if (!keys.has(key)) problems.push(`${code} : clé « ${key} » absente du français`);
}

function sources(dir) {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    const catalog = ["fr", ...BUILT_IN];
    if (statSync(p).isDirectory()) return catalog.some((c) => p.endsWith(join("i18n", c))) ? [] : sources(p);
    return /\.(ts|tsx)$/.test(f) && !catalog.some((c) => p.endsWith(join("i18n", c + ".ts"))) ? [p] : [];
  });
}
const code = sources(join(root, "src")).map((p) => readFileSync(p, "utf8")).join("\n");
for (const key of keys.keys()) {
  if (DYNAMIC.some((re) => re.test(key))) continue;
  if (!code.includes(`"${key}"`) && !code.includes(`'${key}'`) && !code.includes("`" + key + "`")) problems.push(`clé inutilisée « ${key} »`);
}

if (problems.length) {
  console.error(problems.join("\n"));
  console.error(`\n${problems.length} problème(s), ${keys.size} clés.`);
  process.exit(1);
}
console.log(`Catalogue correct : ${keys.size} clés (fr, ${BUILT_IN.join(", ")}).`);
