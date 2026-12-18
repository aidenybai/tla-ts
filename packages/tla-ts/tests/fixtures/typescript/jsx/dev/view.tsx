const Item = (props: { n: number }) => <li>{props.n}</li>;

const seen = [
  <ul>
    <Item n={1} />
    <Item n={2} />
  </ul>,
  <>
    {[3].map((n) => (
      <Item key={n} n={n} />
    ))}
  </>,
].join("\n");
const expected = `jsxDEV static:ul(children=[jsxDEV:li(children=1)@1:40:undefined@5:5:undefined|jsxDEV:li(children=2)@1:40:undefined@6:5:undefined])@4:3:undefined
jsxDEV:fragment(children=[jsxDEV:li(children=3)@1:40:undefined@10:7:undefined])@8:3:undefined`;
if (seen !== expected) throw new Error("seen " + seen);
