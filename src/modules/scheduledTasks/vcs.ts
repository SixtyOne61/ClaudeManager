// Gestion de versions d'un projet, pour savoir quelles actions y sont possibles (voir task.ts).

import { api, type ProjectInfo, type VcsKind } from "../../api";

/** null : projet ou dossier introuvable, ou détection en échec. Jamais rejetée. */
export async function projectVcs(p: ProjectInfo | undefined): Promise<VcsKind | null> {
  if (!p?.path || !p.exists) return null;
  return api.vcsDetect(p.path).then(
    (r) => r.kind,
    () => null,
  );
}
