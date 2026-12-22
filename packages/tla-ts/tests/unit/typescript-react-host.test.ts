import { describe, expect, it } from "vite-plus/test";
import { checkComponents, isOutsideEvent, PASSING, type ComponentStep } from "./react-components";

describe("checks React components against the browser and scheduler they run on", () => {
  const DEBOUNCED: ComponentStep[] = [
    { kind: "mount", name: "Draft" },
    { kind: "wait" },
    { kind: "fire", event: "click button 1", holds: "neverSavesB" },
    { kind: "wait" },
    { kind: "fire", event: "timer 1 after 300ms", holds: "neverSavesB" },
  ];

  it("fires a timer as a step of its own after a user's event", () => {
    const outcome = checkComponents("debounce.tsx", DEBOUNCED);
    expect(outcome.node).toEqual([
      "click button 1: neverSavesB is true",
      "timer 1 after 300ms: neverSavesB is false",
    ]);
    expect(outcome.events.filter(isOutsideEvent)).toEqual([
      "mount Draft",
      "click button 1",
      "timer 1 after 300ms",
    ]);
    expect(outcome.verdict).toBe("Error: Invariant neverSavesB is violated.");
  });

  it("closes the states of a component whose cleanup clears its timer", () => {
    const outcome = checkComponents("debounce.tsx", [], [["saved = text;", 'saved = "a";']]);
    expect(outcome.verdict).toBe(PASSING);
  });

  it("closes the states of a component in React's development build", () => {
    const outcome = checkComponents(
      "debounce.tsx",
      [],
      [["saved = text;", 'saved = "a";']],
      "development",
    );
    expect(outcome.verdict).toBe(PASSING);
  });

  it("fires the timers that one step starts in the order of their delays", () => {
    const outcome = checkComponents("timer-order.tsx", [
      { kind: "mount", name: "Ordered" },
      { kind: "wait" },
      { kind: "fire", event: "timer 1 after 5ms", holds: "slowNeverFires" },
      { kind: "fire", event: "timer 1 after 500ms", holds: "slowNeverFires" },
    ]);
    expect(outcome.node).toEqual([
      "timer 1 after 5ms: slowNeverFires is true",
      "timer 1 after 500ms: slowNeverFires is false",
    ]);
    expect(outcome.events.filter(isOutsideEvent)).toEqual([
      "mount Ordered",
      "timer 1 after 5ms",
      "timer 1 after 500ms",
    ]);
    expect(outcome.verdict).toBe("Error: Invariant slowNeverFires is violated.");
  });

  it("repeats an interval until its component clears it", () => {
    expect(checkComponents("interval.tsx", []).verdict).toBe(PASSING);
  });

  it("runs the callbacks of an animation frame", () => {
    const outcome = checkComponents("frame.tsx", [
      { kind: "mount", name: "Fade" },
      { kind: "wait" },
      { kind: "view" },
      { kind: "fire", event: "frame callbacks" },
      { kind: "wait" },
      { kind: "view" },
    ]);
    expect(outcome.node).toEqual(["<p>hidden</p>", "<p>shown</p>"]);
    expect(outcome.verdict).toBe(PASSING);
  });

  it("gives a form's action the fields that the user typed", () => {
    const outcome = checkComponents("form-action.tsx", [
      { kind: "mount", name: "Contact" },
      { kind: "fire", event: 'change input 2 "b"', holds: "neverSendsB" },
      { kind: "fire", event: "submit form 1" },
      { kind: "wait" },
      { kind: "view" },
    ]);
    expect(outcome.node).toEqual([
      'change input 2 "b": neverSendsB is true',
      "<form><input></input><p>1</p></form>",
    ]);
    expect(outcome.events).toEqual(["mount Contact", 'change input 2 "b"', "submit form 1"]);
    expect(outcome.verdict).toBe("Error: Invariant neverSendsB is violated.");
  });

  it("moves the focus that a handler gives an input", () => {
    const outcome = checkComponents("focus.tsx", [
      { kind: "mount", name: "Finder" },
      { kind: "fire", event: "click button 3" },
      { kind: "wait" },
      { kind: "view" },
    ]);
    expect(outcome.node).toEqual(["<div><input></input><button>focused</button></div>"]);
    expect(outcome.verdict).toBe(PASSING);
  });

  it("parses the markup of dangerouslySetInnerHTML", () => {
    const steps: ComponentStep[] = [{ kind: "mount", name: "Raw" }, { kind: "view" }];
    const outcome = checkComponents("raw-html.tsx", steps, [
      ["<b title='x'>", "<i>"],
      ['b</b>" :', 'b</i>" :'],
    ]);
    expect(outcome.node).toEqual(["<button><b>a & b</b></button>"]);
    expect(outcome.verdict).toBe(PASSING);
  });

  it("stops at markup that its parser can't read", () => {
    expect(checkComponents("raw-html.tsx", []).stop).toBe(
      "tla-ts can't run the browser's Element.innerHTML, which its DOM model leaves out",
    );
  });

  it("shows the fallback of an error boundary", () => {
    const outcome = checkComponents("fallback.tsx", [
      { kind: "mount", name: "App" },
      { kind: "view" },
    ]);
    expect(outcome.node).toContain("<p>failed</p>");
    expect(outcome.verdict).toBe(PASSING);
  });

  it("closes the states of a form whose every submit is a transition", () => {
    expect(checkComponents("saved-form.tsx", []).verdict).toBe(PASSING);
  });

  it("streams a page's shell before the content that it suspends on", () => {
    expect(checkComponents("stream.tsx", []).verdict).toBe(PASSING);
  });

  it("rejects a wrong claim about a streamed page", () => {
    const outcome = checkComponents("stream.tsx", [], [["<b>late</b>", "<b>never</b>"]]);
    expect(outcome.verdict).toBe("Error: Invariant sendsTheShellThenTheRest is violated.");
  });

  it("finds a render that a click tears between two of its units", () => {
    const outcome = checkComponents("torn.tsx", []);
    expect(outcome.verdict).toBe("Error: Invariant neverTears is violated.");
    expect(outcome.events.filter(isOutsideEvent).slice(1)).toEqual([
      "click button 2",
      "click button 3",
    ]);
    expect(outcome.events).toContain("slice 1 normal");
  });

  it("finds no tear in a render that no click changes the store of", () => {
    const outcome = checkComponents("torn.tsx", [], [["store = 1;", ""]]);
    expect(outcome.verdict).toBe(PASSING);
  });

  it("mounts a component that memo wraps, and finds the click that breaks it", () => {
    const outcome = checkComponents("memoed.tsx", []);
    expect(outcome.thrown).toEqual(["click button 1 throws: Error: two"]);
    expect(outcome.events[0]).toBe('mount Memoed {"start":1}');
  });

  it("mounts forwardRef, lazy and class components, and says which export it can't", () => {
    const outcome = checkComponents("exotic.tsx", []);
    expect(outcome.verdict).toBe(PASSING);
    expect(outcome.notes[0]).toBe(
      "tla-ts renders no default export: it's a React component without a name, so bind it to a const first",
    );
    for (const name of ["Forwarded", "Late", "Clicker"]) {
      expect(
        outcome.notes.some((note) => note.startsWith(`tla-ts renders ${name} as a React`)),
      ).toBe(true);
    }
  });
});
