window.observed = [];
for (const type of ["DOMContentLoaded", "load", "pageshow", "readystatechange"]) {
  addEventListener(type, () => observed.push(`${type} ${document.readyState}`), true);
}
document.addEventListener("readystatechange", () =>
  observed.push(`document ${document.readyState}`),
);
addEventListener("error", (event) => observed.push(`error ${event.message}`));
addEventListener("unhandledrejection", (event) => observed.push(`error ${event.reason}`));
