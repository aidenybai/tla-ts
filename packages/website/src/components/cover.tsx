import type { ReactNode } from "react";
import { FloppyDisk } from "./floppy-disk";
import { MazePlan, MoveGraph, SearchLayers, Trace } from "./maze-diagrams";
import { Link } from "./ui/link";

interface PartProps {
  children: ReactNode;
}

const CoverRoot = (props: PartProps) => (
  <div className="mb-20 grid gap-8 text-justify sm:mb-32 sm:grid-cols-2 sm:gap-x-12 lg:grid-cols-3 lg:gap-x-[5.55vw]">
    {props.children}
  </div>
);

interface FigureProps extends PartProps {
  number: string;
}

const Figure = (props: FigureProps) => (
  <figure className="dot-grid relative text-primary">
    <figcaption className="absolute top-1 left-0.5 z-10 font-pixel text-[10px] text-faint [writing-mode:vertical-rl]">
      FIG.{props.number}
    </figcaption>
    {props.children}
  </figure>
);

const CoverDisk = () => (
  <div className="sm:col-span-2 lg:col-start-2">
    <Figure number="001">
      <FloppyDisk />
      <span className="pointer-events-none absolute top-1 right-0 font-pixel text-[10px] text-faint [writing-mode:vertical-rl]">
        [ 3.5″ FLOPPY DISK ]
      </span>
      <span className="pointer-events-none absolute right-0 bottom-4 font-pixel text-[10px] text-faint [writing-mode:vertical-rl]">
        1.44 MB
      </span>
    </Figure>
  </div>
);

const CoverMaze = () => (
  <div className="flex flex-col gap-8 sm:row-span-2 lg:col-start-1 lg:row-start-1">
    <p className="first-letter:float-left first-letter:mr-1 first-letter:text-[3rem]/[0.9]">
      How do you know if a player can reach the heart in this maze? The player starts in the bottom
      left corner. Each press of an arrow key moves them one square, unless a wall or the edge of
      the board blocks the way.
    </p>
    <Figure number="002">
      <MazePlan />
    </Figure>
    <p>
      You could write a test. Press the up arrow three times and check that the heart is safe. The
      test passes, but it only tells you about one path.
    </p>
    <p>
      Try every path instead. Start with the squares one move away. Then try every move from each of
      those squares, and keep going.
    </p>
    <Figure number="003">
      <SearchLayers />
    </Figure>
    <p>
      There’s a catch. The player can go back and forth between two squares forever. That gives you
      infinitely many paths on a board with only 49 squares.
    </p>
    <p>But look at what happens if you go up and then right, or right and then up.</p>
    <Figure number="004">
      <MoveGraph />
    </Figure>
    <p>
      Both paths lead to the same square. The player has the same choices either way, so you only
      need to explore that square once.
    </p>
  </div>
);

const CoverTrace = () => (
  <div className="flex flex-col gap-8">
    <p>
      The player’s position is the <Link href="/docs/state-and-actions">state</Link> of the game. A
      model checker keeps track of which states it’s visited. In this maze, it finds a path to the
      heart in ten moves.
    </p>
    <Figure number="005">
      <Trace />
    </Figure>
    <p>
      Drag the slider to follow the path. The list of moves that breaks the rule is called a{" "}
      <Link href="/docs/reading-a-failure">trace</Link>. You can use it to reproduce the bug.
    </p>
  </div>
);

const CoverIntroduction = (props: PartProps) => (
  <div className="flex flex-col gap-8">
    <p className="font-semibold">TLA-ts lets you check your own TypeScript programs this way.</p>
    <p>
      Write a function that says what must stay true. In the maze, it checks that the player never
      occupies the same square as the heart. This rule is called an{" "}
      <Link href="/docs/invariants">invariant</Link>.
    </p>
    <p>
      TLA-ts translates your code into TLA+ and checks the invariant in each new state. If it fails,
      you get the sequence of calls that broke it.
    </p>
    <p>
      <Link href="#how-it-works">Run the maze below</Link>,{" "}
      <Link href="/docs/quickstart">check your first file</Link>, or copy the prompt for your coding
      agent.
    </p>
    {props.children}
  </div>
);

export const Cover = Object.assign(CoverRoot, {
  Disk: CoverDisk,
  Maze: CoverMaze,
  Trace: CoverTrace,
  Introduction: CoverIntroduction,
});
