import type { ComponentType } from "react";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import Layout from "@/app/layout";
import { justifyContext } from "@/lib/justify-context";
import { justifyHtml } from "@/lib/justify-html";
import { createJsTlaWorker, jsTlaWorkerContext } from "@/lib/js-tla-worker";
import { getPageFile } from "./router";

const pages = import.meta.glob<ComponentType>("./app/**/page.tsx", {
  import: "default",
  eager: true,
});

export const getHtml = (route: string) => {
  const Page = pages[getPageFile(route)];
  return renderToString(
    <justifyContext.Provider
      value={(children, scope, isItalic) =>
        justifyHtml(renderToStaticMarkup(children), scope, isItalic)
      }
    >
      <jsTlaWorkerContext.PartsContext value={createJsTlaWorker()}>
        <Layout>
          <Page />
        </Layout>
      </jsTlaWorkerContext.PartsContext>
    </justifyContext.Provider>,
  );
};
