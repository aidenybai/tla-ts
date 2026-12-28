interface TitleTextProps {
  text: string;
}

export const TitleText = (props: TitleTextProps) =>
  props.text
    .split("`")
    .map((part, index) => ({ part, order: index }))
    .map((piece) =>
      piece.order % 2 === 1 ? (
        <code key={piece.order} className="font-mono text-[0.9em]">
          {piece.part}
        </code>
      ) : (
        piece.part.replaceAll("'", "’")
      ),
    );
