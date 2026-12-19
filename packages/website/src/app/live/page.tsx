import { Article } from "@/components/article";
import { Docs } from "@/components/docs";
import { Footer } from "@/components/footer";
import { Live } from "@/components/live";
import { Section } from "@/components/section";

const Page = () => (
  <Article.Root>
    <Article.Navigation>
      <Article.Back href="/">Home</Article.Back>
    </Article.Navigation>
    <div id="content">
      <Live.Root>
        <Docs.Title>Live bug hunt</Docs.Title>
        <Docs.Summary>
          <p>
            An OpenCode agent on DeepSeek V4.1 Flash Abliterated reads popular npm packages one at a
            time. It reports a bug only after a script it wrote reproduces it.
          </p>
        </Docs.Summary>
        <Docs.Body>
          <Live.Status />
          <Live.Count />
          <Live.Trajectory />
          <Section.Root>
            <Section.Title>Bugs by project</Section.Title>
            <Live.Projects />
          </Section.Root>
          <Section.Root>
            <Section.Title>Every bug</Section.Title>
            <Live.Bugs />
          </Section.Root>
        </Docs.Body>
      </Live.Root>
    </div>
    <Footer />
  </Article.Root>
);

export default Page;
