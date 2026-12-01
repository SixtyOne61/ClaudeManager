# Reviewer : vraie lecture seule (liste blanche Read, Grep, Glob, sans MCP)

Status: resolved

## Pourquoi

Le reviewer est lancé avec `--disallowedTools Bash,PowerShell,Edit,Write,NotebookEdit` (`REVIEWER_DISALLOWED_TOOLS`, `src-tauri/src/review/mod.rs`). C'est une liste noire, et elle laisse passer :

- **les outils MCP qui écrivent** : actions domotiques, écriture de documents, etc., selon les serveurs de l'utilisateur ;
- **`Agent`**, qui peut lancer un sous-agent disposant d'Edit et de Bash ;
- `WebFetch` et `WebSearch`.

Les définitions de tous les outils MCP sont en plus chargées au démarrage. Ça fait des milliers à des dizaines de milliers de tokens, relus à chaque tour.

Décision : une **liste blanche** `Read, Grep, Glob`, et **aucun serveur MCP**.

## Ce qu'on veut

- **Vérifier d'abord** avec `claude --help`, sur la version installée, les options disponibles :
  - restreindre les outils intégrés disponibles (`--tools Read,Grep,Glob` ou équivalent) ;
  - ne charger aucun MCP (`--strict-mcp-config` sans `--mcp-config`, ou équivalent).

  Noter dans les commentaires du ticket la forme retenue et la version testée.
- **`reviewer_args` :** passer ces options à la place de `--disallowedTools`. Si l'option de liste blanche n'existe pas, garder `--disallowedTools` en y ajoutant `Agent`, `WebFetch` et `WebSearch`, puis `--strict-mcp-config`.
- **Commentaires :** renommer la constante et mettre à jour son commentaire, ainsi que la spec (« Boucle automatique », point 2, commande de lancement).
- **Contrôle à la main :** lancer un `/pair-review` et vérifier dans le terminal du reviewer (`/mcp`, liste des outils) qu'aucun MCP n'est chargé et qu'aucun outil d'écriture ou de shell n'est disponible.

## Vérifications

- Test de `reviewer_args` : les options attendues sont présentes, et il n'y a plus de liste noire incomplète.
- `cargo test`. Contrôle à la main ci-dessus.

## Comments

- Vérifié avec `claude --help` sur Claude Code **2.1.333** : `--tools <tools...>` (« Built-in tools to make available ») et `--strict-mcp-config` (« Only use MCP servers from --mcp-config ») existent.
- Forme retenue dans `reviewer_args` : `--model <modèle> --tools=Read,Grep,Glob --strict-mcp-config`. La forme `--tools=…` évite que l'option, qui accepte plusieurs valeurs, avale l'argument suivant. Constante renommée `REVIEWER_TOOLS`.
- Contrôle à la main (`/mcp` et liste des outils dans le terminal du reviewer) : **reste à faire** par l'utilisateur, le reviewer tournant sans terminal affiché.
