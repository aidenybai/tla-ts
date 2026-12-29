import type { MouseEvent } from "react";

const LISTED =
  '["text TEXT","text null","radio radio","text odd","number number"] 5 5 0,1,2,3,4 undefined true true true true,false 1 1 0 false';

export const Fields = () => {
  const check = (event: MouseEvent<HTMLButtonElement>) => {
    const form = event.currentTarget.form!;
    const inputs = form.querySelectorAll("input");
    const types: string[] = [];
    inputs.forEach((input) => types.push(`${input.type} ${input.getAttribute("type")}`));
    const seen = [
      JSON.stringify(types),
      inputs.length,
      [...inputs].length,
      Object.keys(inputs),
      typeof Reflect.get(inputs, "map"),
      inputs.item(9) === null,
      inputs[9] === undefined,
      inputs.item(0).form === form,
      [...form.querySelectorAll("output")].map((output) => output.form === form),
      form.querySelectorAll('[type="radio"]').length,
      document.querySelectorAll('input[name="size"][type="radio"]').length,
      form.querySelectorAll("section").length,
      inputs[1].matches('[type="text"]'),
    ].join(" ");
    if (seen !== LISTED) throw new Error(seen);
  };
  return (
    <form id="fields">
      <input type="TEXT" disabled />
      <input disabled />
      <input type="radio" name="size" disabled />
      <input type="odd" disabled />
      <input type="number" disabled />
      <button type="button" onClick={check}>
        Check
      </button>
      <output form="fields" />
      <output form="other" />
    </form>
  );
};
