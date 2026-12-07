import { InlineCode } from "@/components/ui/inline-code";
import { Link } from "@/components/ui/link";

const INLINE = /(`[^`]+`|\[[^\]]+\]\([^)]+\))/;
const LINK = /^\[(?<label>[^\]]+)\]\((?<href>[^)]+)\)$/;

export const renderProse = (text: string) =>
  text.split(INLINE).map((part, index) => {
    const key = `${index}:${part}`;
    if (part.startsWith("`")) return <InlineCode key={key}>{part.slice(1, -1)}</InlineCode>;
    const link = LINK.exec(part)?.groups;
    return link === undefined ? (
      part
    ) : (
      <Link key={key} href={link.href}>
        {link.label}
      </Link>
    );
  });

interface ProseProps {
  children: string;
}

export const Prose = (props: ProseProps) => (
  <p className="text-pretty">{renderProse(props.children)}</p>
);
