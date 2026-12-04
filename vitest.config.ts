// Tests des fonctions pures de l'interface (`npm test`). Limités à `src/` : les worktrees de
// `.claude/worktrees` contiennent des copies du dépôt qu'il ne faut pas tester ici.
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { include: ["src/**/*.test.ts", "src/**/*.test.tsx"] },
});
