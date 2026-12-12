import { Footer } from "@/components/footer";
import { Hero } from "@/components/hero";
import { FloppyDisk } from "@/components/floppy-disk";
import { Link } from "@/components/ui/link";

const Page = () => (
  <>
    <main id="content" className="mx-auto max-w-[1600px] px-4 pt-4 sm:px-10 sm:pt-10">
      <Hero.Root>
        <Hero.Title isDancing>404</Hero.Title>
        <Hero.Body>
          <p>
            This page doesn’t exist. <Link href="/">Go home</Link>.
          </p>
          <Hero.Links />
        </Hero.Body>
      </Hero.Root>
      <div className="mx-auto max-w-xl">
        <FloppyDisk />
      </div>
    </main>
    <Footer />
  </>
);

export default Page;
