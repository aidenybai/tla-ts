import { Footer } from "@/components/footer";
import { Hero } from "@/components/hero";
import { buttonVariants } from "@/components/ui/button-variants";

const Page = () => (
  <div className="mx-auto max-w-[644px] px-6 py-16 text-prose sm:py-28">
    <main id="content">
      <Hero.Root>
        <Hero.Title isDancing>404</Hero.Title>
        <Hero.Body>
          <p>This page doesn&rsquo;t exist.</p>
          <div className="flex">
            <a href="/" className={buttonVariants()}>
              Home
            </a>
          </div>
        </Hero.Body>
      </Hero.Root>
    </main>
    <Footer />
  </div>
);

export default Page;
