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

const EMPTY_ROOT = '<div id="root"></div>';

export const getHtml = (route: string, shell: string) => {
  const Page = pages[getPageFile(route)];
  const styles: string[] = [];
  const body = renderToString(
    <justifyContext.Provider
      value={(children, isItalic, id) => {
        const paragraph = justifyHtml(renderToStaticMarkup(children), isItalic, id);
        styles.push(paragraph.css);
        return paragraph.html;
      }}
    >
      <jsTlaWorkerContext.PartsContext value={createJsTlaWorker()}>
        <Layout>
          <Page route={route} />
        </Layout>
      </jsTlaWorkerContext.PartsContext>
    </justifyContext.Provider>,
  );
  const page =
    styles.length === 0
      ? shell
      : shell.replace("</head>", () => `<style>${styles.join("")}</style></head>`);
  return page.replace(EMPTY_ROOT, () => `<div id="root">${body}</div>`);
};
