import { install, prompt } from "virtual:site-data";
import { Code } from "@/components/code";
import { Prompt } from "@/components/prompt";
import { Section } from "@/components/section";
import { InlineCode } from "@/components/ui/inline-code";

export const INSTALL_TITLE = "Install";

export const Install = () => (
  <Section.Root>
    <Section.Title>{INSTALL_TITLE}</Section.Title>
    <p className="text-pretty">Paste this prompt into your coding agent:</p>
    <Prompt text={prompt} />
    <p className="text-pretty">Or install it yourself:</p>
    <Code.Root source={install}>
      <Code.Content />
      <Code.Actions>
        <Code.Copy />
      </Code.Actions>
    </Code.Root>
    <p className="text-pretty">
      Or skip the install and run <InlineCode>npx tla [file].ts</InlineCode> directly.
    </p>
  </Section.Root>
);
