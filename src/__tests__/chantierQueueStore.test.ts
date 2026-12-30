// Enregistrement des files du Chantier (src/modules/chantier/queueStore.ts) : lecture en échec.
import { beforeEach, expect, it, vi } from "vitest";
import { newQueue } from "../modules/chantier/queue";

const api = vi.hoisted(() => ({ chantierQueuesLoad: vi.fn(), chantierQueuesSave: vi.fn() }));
vi.mock("../api", async (importOriginal) => ({ ...(await importOriginal<typeof import("../api")>()), api }));

/** Nouvelle session de l'app : module rechargé, rien en mémoire. */
async function restart() {
  vi.resetModules();
  return import("../modules/chantier/queueStore");
}
/** Laisse partir les enregistrements en attente. */
const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  api.chantierQueuesSave.mockResolvedValue(undefined);
});

it("lecture impossible : une modification n'enregistre rien, et l'essai suivant relit", async () => {
  api.chantierQueuesLoad.mockRejectedValueOnce("verrouillé").mockResolvedValueOnce({ a: newQueue(null) });
  const store = await restart();
  const changed = vi.fn();
  store.subscribeQueues(changed);
  await store.loadQueues();
  expect(changed).toHaveBeenCalledTimes(1); // l'interface affiche l'erreur
  store.updateQueue("b", () => newQueue(null));
  await settle();
  expect(api.chantierQueuesSave).not.toHaveBeenCalled();
  expect(store.getQueue("b")).toBeUndefined();

  await store.loadQueues();
  store.updateQueue("b", () => newQueue(null));
  await settle();
  expect(Object.keys(api.chantierQueuesSave.mock.calls[0][0])).toEqual(["a", "b"]);
});

it("avant la fin de la lecture, une modification n'enregistre rien", async () => {
  api.chantierQueuesLoad.mockResolvedValue({ a: newQueue(null) });
  const store = await restart();
  const loading = store.loadQueues();
  store.updateQueue("b", () => newQueue(null));
  await loading;
  await settle();
  expect(api.chantierQueuesSave).not.toHaveBeenCalled();
  expect([...store.allQueues().keys()]).toEqual(["a"]);
});

it("aucun fichier : la première file est enregistrée", async () => {
  api.chantierQueuesLoad.mockResolvedValue(null);
  const store = await restart();
  await store.loadQueues();
  store.updateQueue("a", () => newQueue(null));
  await settle();
  expect(api.chantierQueuesSave).toHaveBeenCalledTimes(1);
});
