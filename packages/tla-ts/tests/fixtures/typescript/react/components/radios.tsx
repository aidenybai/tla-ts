import { useState, type FormEvent } from "react";

const SIZES = ["small", "large"];

export const Controlled = () => {
  const [size, setSize] = useState("small");
  const [isRepeated, setIsRepeated] = useState(false);
  const pick = (picked: string) => {
    setSize(picked);
    setIsRepeated(picked === size);
  };
  return (
    <form>
      {SIZES.map((option) => (
        <input
          key={option}
          type="radio"
          name="size"
          checked={size === option}
          onChange={() => pick(option)}
        />
      ))}
      <p>{isRepeated ? "picked again" : size}</p>
    </form>
  );
};

export const Uncontrolled = ({ isKept }: { isKept: boolean }) => {
  const [picked, setPicked] = useState("small");
  const show = (event: FormEvent<HTMLFormElement>) => {
    const values: string[] = [];
    event.currentTarget
      .querySelectorAll<HTMLInputElement>('input[name="size"]')
      .forEach((input) => input.checked && values.push(input.value));
    setPicked(values.join(" and "));
  };
  return (
    <>
      <form onChange={show} onClick={(event) => isKept && event.preventDefault()}>
        {SIZES.map((option) => (
          <input
            key={option}
            type="radio"
            name="size"
            value={option}
            defaultChecked={option === "small"}
          />
        ))}
        <input type="radio" name="color" value="red" defaultChecked />
        <p>{picked}</p>
      </form>
      <form>
        <input type="radio" name="size" value="medium" defaultChecked />
      </form>
    </>
  );
};

export const neverPicksLarge = (): boolean => !document.body.textContent?.includes("large");

export const neverPicksAgain = (): boolean => !document.body.textContent?.includes("again");

export const picksOnePerGroup = (): boolean => {
  const inputs = [...document.querySelectorAll("input")];
  return inputs.every(
    (input) =>
      inputs.filter(
        (other) => other.checked && other.name === input.name && other.form === input.form,
      ).length === 1,
  );
};
