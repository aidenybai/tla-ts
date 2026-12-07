import { Footer } from "@/components/footer";
import { Hero } from "@/components/hero";
import { buttonVariants } from "@/components/ui/button-variants";

const Page = () => (
  <main className="mx-auto max-w-[644px] px-6 py-16 text-prose sm:py-28">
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
    <Footer />
  </main>
);

export default Page;
