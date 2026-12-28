import type { Measure, WorkerCount } from "@/lib/checkers";

export interface Selection {
  workers: WorkerCount;
  measure: Measure;
  model: string | null;
}

interface ModelOrder {
  model: string;
  columns: number[];
}

export interface PrerenderedView {
  workers: WorkerCount;
  measure: Measure;
  html: string | undefined;
  orders: ModelOrder[];
}

export const getSelection = (search: string): Selection => {
  const parameters = new URLSearchParams(search);
  return {
    workers: parameters.get("workers") === "4" ? "4" : "1",
    measure: parameters.get("measure") === "memory" ? "memory" : "time",
    model: parameters.get("model"),
  };
};

const restoreResults = (selection: Selection, views: PrerenderedView[]) => {
  const root = document.currentScript?.parentElement;
  const view = views.find(
    (innerView) =>
      innerView.workers === selection.workers && innerView.measure === selection.measure,
  );
  if (!root || !view) return;
  if (view.html !== undefined) {
    const template = document.createElement("template");
    template.innerHTML = view.html;
    const ids = Array.from(root.querySelectorAll("[id]"), (element) => element.id);
    for (const [index, element] of template.content.querySelectorAll("[id]").entries()) {
      element.id = ids[index];
    }
    document.currentScript?.previousElementSibling?.replaceWith(template.content);
  }
  const modelIndex = view.orders.findIndex((order) => order.model === selection.model);
  const table = root.querySelector<HTMLTableElement>("figure table");
  if (modelIndex !== -1 && table) {
    for (const row of table.rows) {
      const cells = Array.from(row.cells).slice(1);
      row.append(...view.orders[modelIndex].columns.map((column) => cells[column]));
    }
    table.querySelector("[aria-pressed=true]")?.setAttribute("aria-pressed", "false");
    table.rows[modelIndex + 1].querySelector("button")?.setAttribute("aria-pressed", "true");
    root.querySelector("figure > p > span")?.replaceChildren(view.orders[modelIndex].model);
  }
  root.removeAttribute("style");
};

export const HIDE_RESULTS_SCRIPT = `if(location.search)document.currentScript.parentElement.style.visibility="hidden"`;

export const getRestoreScript = (views: PrerenderedView[]) =>
  `if(location.search)(${restoreResults})((${getSelection})(location.search),${JSON.stringify(views).replaceAll("<", "\\u003c")})`;
