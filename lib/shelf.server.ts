import { AsyncLocalStorage } from "node:async_hooks";
import { setShelfReader, sharedShelf, type Shelf } from "./ledger";

const shelves = new AsyncLocalStorage<Shelf>();

setShelfReader(() => shelves.getStore() ?? sharedShelf());

function empty(): Shelf {
  return { live: false, name: "", vendors: [], payments: [], officers: [], counters: [] };
}

/** One request, one company. A second request cannot swap the bills this request is judging. */
export function enterShelf<T>(job: () => Promise<T>): Promise<T> {
  return shelves.run(empty(), job);
}
