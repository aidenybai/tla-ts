import { useState } from "react";
import { chapterIndex } from "virtual:site-data";
import { DOCS_GROUPS, DOCS_SLUGS, getDocsRoute } from "@/lib/docs";
import { Section } from "./section";
import { ToggleGroup } from "./ui/toggle-group";

export const ManualIndex = () => {
  const [unit, setUnit] = useState("words");
  return (
    <nav aria-label="Documentation">
      <div className="mb-12 flex items-center gap-4 sm:mb-20">
        <Section.Title>Docs</Section.Title>
        <span aria-hidden className="h-px flex-1 bg-foreground" />
        <ToggleGroup.Root label="Show chapter" variant="tabs" value={unit} onValueChange={setUnit}>
          <ToggleGroup.Item value="pages">Pages</ToggleGroup.Item>
          <ToggleGroup.Item value="words">Words</ToggleGroup.Item>
        </ToggleGroup.Root>
      </div>
      <div className="gap-x-[5vw] sm:columns-2 xl:columns-3">
        {DOCS_GROUPS.map((group, index) => (
          <section key={group.title} className="break-inside-avoid pb-8">
            <h3 className="mb-4 font-pixel uppercase">
              {index + 1}. {group.title}
            </h3>
            <ul className="list-disc pl-8 marker:text-[10px]">
              {group.slugs.map((slug) => (
                <li key={slug}>
                  <a
                    href={getDocsRoute(slug)}
                    className="flex items-baseline gap-1 py-1 hover:text-primary pointer-coarse:py-2.5"
                  >
                    <span>{chapterIndex[slug].title}</span>
                    <span className="min-w-3 flex-1 border-b border-dotted border-input" />
                    <span className="shrink-0 font-pixel text-[10px] text-faint uppercase">
                      {unit === "words"
                        ? `${chapterIndex[slug].words.toLocaleString("en-US")} words`
                        : `Page ${DOCS_SLUGS.indexOf(slug) + 1}`}
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </nav>
  );
};
