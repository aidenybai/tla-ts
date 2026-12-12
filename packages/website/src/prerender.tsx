import type { ComponentType } from "react";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import Layout from "@/app/layout";
import { justifyContext } from "@/lib/justify-context";
import { justifyHtml } from "@/lib/justify-html";
import { createJsTlaWorker, jsTlaWorkerContext } from "@/lib/js-tla-worker";
import { getPageFile, type PageProps } from "./router";

const pages = import.meta.glob<ComponentType<PageProps>>("./app/**/page.tsx", {
  import: "default",
  eager: true,
});

export const getHtml = (route: string) => {
  const Page = pages[getPageFile(route)];
  return renderToString(
    <justifyContext.Provider
      value={(children, isItalic) => justifyHtml(renderToStaticMarkup(children), isItalic)}
    >
      <jsTlaWorkerContext.PartsContext value={createJsTlaWorker()}>
        <Layout>
          <Page route={route} />
        </Layout>
      </jsTlaWorkerContext.PartsContext>
    </justifyContext.Provider>,
  );
};
