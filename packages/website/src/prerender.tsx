import type { ComponentType } from "react";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import Layout from "@/app/layout";
import { bugSectionsContext } from "@/lib/bug-sections";
import { justifyContext, type Justify } from "@/lib/justify-context";
import { justifyHtml } from "@/lib/justify-html";
import { createJsTlaWorker, jsTlaWorkerContext } from "@/lib/js-tla-worker";
import { renderContext, type Render } from "@/lib/render-context";
import type { ContentSection } from "@/lib/site-data";
import { getPageFile, type PageProps } from "./router";

const pages = import.meta.glob<ComponentType<PageProps>>("./app/**/page.tsx", {
  import: "default",
  eager: true,
});

const justify: Justify = (children, isItalic) =>
  justifyHtml(renderToStaticMarkup(children), isItalic);

const render: Render = (node) =>
  renderToString(<justifyContext.Provider value={justify}>{node}</justifyContext.Provider>);

export const getHtml = (route: string, bugSections?: ContentSection[]) => {
  const Page = pages[getPageFile(route)];
  return renderToString(
    <justifyContext.Provider value={justify}>
      <renderContext.Provider value={render}>
        <jsTlaWorkerContext.PartsContext value={createJsTlaWorker()}>
          <bugSectionsContext.Provider value={bugSections}>
            <Layout>
              <Page route={route} />
            </Layout>
          </bugSectionsContext.Provider>
        </jsTlaWorkerContext.PartsContext>
      </renderContext.Provider>
    </justifyContext.Provider>,
  );
};
