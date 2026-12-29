---
"tla": patch
---

A check of a React component that names `onPointerDown`, `onMouseDown`, `onPointerUp` or `onMouseUp`, or a listener for one of those events, now presses and releases the mouse before each click, as a browser does. Menus that open when the mouse goes down now open. The same holds where a package that the component uses handles one of those events. tla-ts stops by name where a press removes the element it pressed and another handler would hear the release.
