import { useState } from "react";

export const FloppyDisk = () => {
  const [isAssembled, setIsAssembled] = useState(false);
  return (
    <button
      type="button"
      aria-label="Assemble floppy disk"
      aria-pressed={isAssembled}
      onClick={() => setIsAssembled(!isAssembled)}
      className="group block w-full cursor-zoom-out text-primary aria-pressed:cursor-zoom-in"
    >
      <svg
        aria-hidden
        viewBox="0 0 880 824"
        fill="var(--card)"
        stroke="currentColor"
        strokeLinejoin="round"
        className="w-full font-pixel text-xs motion-safe:[&>use]:transition-transform motion-safe:[&>use]:duration-700 motion-safe:[&>use]:ease-in-out"
      >
        <g className="transition-opacity duration-300 group-aria-pressed:opacity-0 motion-reduce:transition-none">
          <use href="/disk.svg#guides" />
          <g stroke="none" fill="currentColor">
            <text x="300" y="48">
              HD NOTCH
            </text>
            <text x="664" y="150">
              TOP SHELL
            </text>
            <text x="168" y="298">
              DUST LINER
            </text>
            <text x="168" y="548">
              DUST LINER
            </text>
            <text x="632" y="408">
              MAGNETIC DISK
            </text>
            <text x="632" y="432">
              HUB
            </text>
            <text x="680" y="542">
              WRITE PROTECT TAB
            </text>
            <text x="676" y="665">
              WRITE PROTECT NOTCH
            </text>
            <text x="154" y="650">
              BOTTOM SHELL
            </text>
            <text x="115" y="724">
              SHUTTER
            </text>
            <text x="502" y="766">
              LIFTER
            </text>
            <text x="354" y="806">
              SHUTTER SPRING
            </text>
          </g>
        </g>
        <use
          href="/disk.svg#base"
          x="445"
          y="563"
          className="group-aria-pressed:-translate-y-[251px]"
        />
        <use
          href="/disk.svg#tab"
          x="712"
          y="555"
          className="group-aria-pressed:translate-x-[-105px] group-aria-pressed:translate-y-[-140px]"
        />
        <use
          href="/disk.svg#liner"
          x="441"
          y="544"
          className="group-aria-pressed:-translate-y-[123px]"
        />
        <use href="/disk.svg#medium" x="441" y="418" />
        <use
          href="/disk.svg#liner"
          x="441"
          y="294"
          className="group-aria-pressed:translate-y-[121px]"
        />
        <use
          href="/disk.svg#lid"
          x="445"
          y="34"
          className="group-aria-pressed:translate-y-[271px]"
        />
        <use
          href="/disk.svg#shutter"
          x="231"
          y="704"
          className="group-aria-pressed:translate-x-[128px] group-aria-pressed:-translate-y-[294px]"
        />
        <g className="transition-opacity duration-300 group-aria-pressed:opacity-0 motion-reduce:transition-none">
          <use href="/disk.svg#pointers" />
        </g>
      </svg>
    </button>
  );
};
