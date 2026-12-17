import { createContext, useContext, useState } from "react";

const Theme = createContext("light");

let seen = "";

const Label = () => {
  const theme = useContext(Theme);
  seen = theme;
  return <b>{theme}</b>;
};

export const Themed = () => {
  const [theme, setTheme] = useState("light");
  return (
    <Theme.Provider value={theme}>
      <button onClick={() => setTheme(theme === "light" ? "dark" : "light")}>toggle</button>
      <Label />
    </Theme.Provider>
  );
};

export const staysLight = (): boolean => seen !== "dark";
