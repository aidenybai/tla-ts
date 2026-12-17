import type { ComponentType } from "react";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import Layout from "@/app/layout";
import { bugSectionsContext } from "@/lib/bug-sections";
import { justifyContext } from "@/lib/justify-context";
import { justifyHtml } from "@/lib/justify-html";
import { createJsTlaWorker, jsTlaWorkerContext } from "@/lib/js-tla-worker";
import type { ContentSection } from "@/lib/site-data";
import { getPageFile, type PageProps } from "./router";

const pages = import.meta.glob<ComponentType<PageProps>>("./app/**/page.tsx", {
  import: "default",
  eager: true,
});

export const getHtml = (route: string, bugSections?: ContentSection[]) => {
  const Page = pages[getPageFile(route)];
  return renderToString(
    <justifyContext.Provider
      value={(children, isItalic) => justifyHtml(renderToStaticMarkup(children), isItalic)}
    >
      <jsTlaWorkerContext.PartsContext value={createJsTlaWorker()}>
        <bugSectionsContext.Provider value={bugSections}>
          <Layout>
            <Page route={route} />
          </Layout>
        </bugSectionsContext.Provider>
      </jsTlaWorkerContext.PartsContext>
    </justifyContext.Provider>,
  );
};
