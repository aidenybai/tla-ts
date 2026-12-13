import type { ComponentType } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import Layout from "@/app/layout";
import { createJsTlaWorker, jsTlaWorkerContext } from "@/lib/js-tla-worker";
import { getPageFile, NOT_FOUND_ROUTE, type PageProps } from "./router";
import "./app/globals.css";

const pages = import.meta.glob<ComponentType<PageProps>>("./app/**/page.tsx", {
  import: "default",
});
const route = location.pathname.replace(/(?:\/index\.html|\.html|\/)$/, "") || "/";
const worker = createJsTlaWorker();
const Page = await (pages[getPageFile(route)] ?? pages[getPageFile(NOT_FOUND_ROUTE)])();

const root = document.getElementById("root");
const page = (
  <jsTlaWorkerContext.PartsContext value={worker}>
    <Layout>
      <Page route={route} />
    </Layout>
  </jsTlaWorkerContext.PartsContext>
);
if (root?.hasChildNodes()) hydrateRoot(root, page);
else if (root) createRoot(root).render(page);
