let navigations = 0;

export const Nav = () => (
  <nav>
    <a
      href="/about"
      onClick={(event) => {
        event.preventDefault();
        navigations += 1;
      }}
    >
      about
    </a>
  </nav>
);

export const fewNavigations = (): boolean => navigations < 2;
