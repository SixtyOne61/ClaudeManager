// Catalogue de référence (français), découpé par zone de l'interface. Chaque fichier préfixe
// ses clés par sa zone (`sidebar.…`, `project.…`) : deux fichiers ne partagent aucune clé
// (vérifié par scripts/i18n-check.mjs).

import common from "./fr/common";
import app from "./fr/app";
import project from "./fr/project";
import sidebar from "./fr/sidebar";
import hubs from "./fr/hubs";
import conversation from "./fr/conversation";
import settings from "./fr/settings";
import suggestions from "./fr/suggestions";
import checks from "./fr/checks";
import slash from "./fr/slash";
import tools from "./fr/tools";
import handoff from "./fr/handoff";
import skills from "./fr/skills";
import diff from "./fr/diff";
import changes from "./fr/changes";
import review from "./fr/review";
import chantier from "./fr/chantier";
import scheduledTasks from "./fr/scheduledTasks";
import pendingPrompts from "./fr/pendingPrompts";
import account from "./fr/account";
import errors from "./fr/errors";

export const FR = {
  ...common,
  ...app,
  ...project,
  ...sidebar,
  ...hubs,
  ...conversation,
  ...settings,
  ...suggestions,
  ...checks,
  ...slash,
  ...tools,
  ...handoff,
  ...skills,
  ...diff,
  ...changes,
  ...review,
  ...chantier,
  ...scheduledTasks,
  ...pendingPrompts,
  ...account,
  ...errors,
} as const;

export type MessageKey = keyof typeof FR;
