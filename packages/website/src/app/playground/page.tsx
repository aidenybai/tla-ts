import { Playground } from "@/components/playground/playground";

const Page = () => (
  <Playground.Root>
    <Playground.Header>
      <Playground.Mode />
      <Playground.Settings />
      <Playground.Files />
      <Playground.Run />
    </Playground.Header>
    <Playground.Workspace>
      <Playground.Result />
      <Playground.Code>
        <Playground.Arrows />
        <Playground.Panes source={<Playground.Source />} output={<Playground.Output />} />
      </Playground.Code>
      <Playground.Chart />
    </Playground.Workspace>
  </Playground.Root>
);

export default Page;
