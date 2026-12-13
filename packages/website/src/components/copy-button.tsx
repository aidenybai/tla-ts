import { useState } from "react";
import { COPY_STATUS_TEXT, useCopy } from "@/hooks/use-copy";
import { CopyIcon } from "./copy-icon";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";

interface CopyButtonProps {
  text: string;
}

export const CopyButton = (props: CopyButtonProps) => {
  const copy = useCopy(props.text);
  const [isHovered, setIsHovered] = useState(false);
  return (
    <>
      <Tooltip.Root open={isHovered || copy.status !== "idle"} onOpenChange={setIsHovered}>
        <Tooltip.Trigger
          closeOnClick={false}
          render={
            <Button
              size="icon"
              aria-label={`Copy ${props.text.slice(0, props.text.search(/\n|$/))}`}
              onClick={copy.copy}
            />
          }
        >
          <CopyIcon status={copy.status} />
        </Tooltip.Trigger>
        <Tooltip.Content>
          <span className="min-w-[6ch] text-center">{COPY_STATUS_TEXT[copy.status] || "Copy"}</span>
        </Tooltip.Content>
      </Tooltip.Root>
      <span role="status" className="sr-only">
        {COPY_STATUS_TEXT[copy.status]}
      </span>
    </>
  );
};
