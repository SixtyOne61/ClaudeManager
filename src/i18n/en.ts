// Catalogue anglais, livré avec l'app : mêmes fichiers et mêmes clés que le français
// (src/i18n/fr/, vérifié par TypeScript pour les clés manquantes et par
// scripts/i18n-check.mjs pour les clés en trop et les variables).

import type { MessageKey } from "./fr";
import common from "./en/common";
import app from "./en/app";
import project from "./en/project";
import sidebar from "./en/sidebar";
import hubs from "./en/hubs";
import conversation from "./en/conversation";
import settings from "./en/settings";
import suggestions from "./en/suggestions";
import checks from "./en/checks";
import slash from "./en/slash";
import tools from "./en/tools";
import handoff from "./en/handoff";
import skills from "./en/skills";
import diff from "./en/diff";
import changes from "./en/changes";
import review from "./en/review";
import chantier from "./en/chantier";
import scheduledTasks from "./en/scheduledTasks";
import pendingPrompts from "./en/pendingPrompts";
import account from "./en/account";
import errors from "./en/errors";

export const EN: Record<MessageKey, string> = {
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
};
